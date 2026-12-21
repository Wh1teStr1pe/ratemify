import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { preloadScope } from '../../../src/application/session/preload_scope';
import { createPreloadRatings } from '../../../src/application/use_cases/ratings/preload_ratings';
import type { ListRefresh } from '../../../src/application/use_cases/ratings/refresh_title_ratings';
import { defaultRatingsPolicy as policy } from '../../../src/domain/value_objects/ratings_policy';
import { key, scores, titleFrom } from '../../fixtures/builders/media';
import { settle } from '../../fixtures/fakes/manual_scheduler';

const movie = key('movie', 1);
const selection = { imdb: true, kp: true };
const query = { media: movie, selection, card: scores(), enrich: true };
const clock = { now: () => 1 };

test('a synchronous refresh can finish a list item without a failed lookup or retained subscription', async () => {
  for (const outcome of ['success', 'refused']) {
    const errors: string[] = [];
    let detached = 0;
    const diagnostics = { report(error: { code: string }) { errors.push(error.code); } };
    const scope = preloadScope(createCacheEpoch(), diagnostics, clock);
    const refresh: ListRefresh = (_key, output, _priority, failed) => {
      if (outcome === 'success') output(scores(7));
      else failed();
      return () => { detached++; };
    };
    const preload = createPreloadRatings({ peek: () => undefined, needsRecovery: () => false },
      async () => scores(), refresh, scope, clock, policy, diagnostics);
    const stop = preload([query]);
    await settle();
    assert.deepEqual(errors, []);
    stop();
    assert.equal(detached, 0, 'completed work is already released by its owner');
  }
});

test('only the first active completion counts as a useful sample and closing stops only unfinished work', async () => {
  for (const mode of ['complete', 'unchanged', 'stale', 'closed', 'evicted']) {
    const metrics: string[] = [];
    let ready = false, detach = 0;
    let finish!: () => void;
    const diagnostics = { report() {}, measure(name: string) { metrics.push(name); } };
    const scope = preloadScope(createCacheEpoch(), diagnostics, clock);
    const title = titleFrom(movie, { imdb: '7.0', kp: '8.0', expires: mode === 'stale' ? 0 : 20 });
    const preload = createPreloadRatings({
      peek: () => ready && mode !== 'evicted' ? title : undefined,
      needsRecovery: () => false,
    }, async () => mode === 'unchanged' ? title.ratings : scores(), (_media, done, priority) => {
      assert.equal(priority?.(), 'background');
      finish = () => { ready = true; done(title.ratings); };
      return () => { detach++; };
    }, scope, clock, policy, diagnostics);
    const stop = preload([query]);
    await settle();
    if (mode === 'closed') stop();
    finish();
    finish();
    scope.displayed(movie);
    stop();
    await settle();
    assert.equal(detach, mode === 'closed' ? 1 : 0);
    const expected = mode === 'complete' ? ['backgroundSamples', 'backgroundUseful', 'backgroundViewed'] :
      mode === 'unchanged' ? ['backgroundSamples'] : [];
    assert.deepEqual(metrics, expected, mode);
  }
});

test('a queued inline observation preserves each score updated during the wait', async () => {
  for (const mode of ['new', 'changed', 'evicted', 'same', 'empty', 'fresh']) {
    const title = (imdb: string | null, expires = 0) => titleFrom(movie, { imdb, kp: null, expires });
    const before = mode === 'new' ? undefined : title('7.0', mode === 'fresh' ? 100 : 0);
    const after = mode === 'evicted' ? undefined : mode === 'same' ? title('7.0') :
      mode === 'empty' ? title(null) : title('8.0');
    let waiting = true;
    const diagnostics = { report() {} };
    const seen: ReturnType<typeof scores>[] = [];
    const scope = preloadScope(createCacheEpoch(), diagnostics, clock);
    const preload = createPreloadRatings({
      peek: key => key.id === '1' ? (waiting ? before : after) : undefined,
      needsRecovery: () => false,
    }, async (key, card) => {
      if (key.id === '1') seen.push(card);
      return card;
    }, () => { throw Error('disabled'); }, scope, clock, policy, diagnostics);
    const snapshot = mode === 'fresh' ? scores() : scores(6, 9);
    const stop = preload([...Array.from({ length: 4 }, (_, n) => ({
      ...query, media: key('movie', n + 2), enrich: false,
    })), { ...query, card: snapshot, enrich: false }]);
    waiting = false;
    await settle();
    const expected = mode === 'fresh' ? [] : [mode === 'new' || mode === 'changed' ? scores(null, 9) : snapshot];
    assert.deepEqual(seen, expected, mode);
    stop();
  }
});

test('closing a list settles the waiting worker even when the transport never calls back', async () => {
  const diagnostics = { report() {} };
  const scope = preloadScope(createCacheEpoch(), diagnostics, clock);
  const open = scope.open.bind(scope);
  let workerExited = false, started = 0, stopped = 0;
  scope.open = keys => {
    const batch = open(keys);
    return { ...batch, active() {
      const active = batch.active();
      if (!active) workerExited = true;
      return active;
    } };
  };
  const preload = createPreloadRatings({ peek: () => undefined, needsRecovery: () => false },
    async () => scores(), () => {
      started++;
      return () => { stopped++; };
    }, scope, clock, policy, diagnostics);
  const close = preload([query]);
  await settle();
  assert.equal(started, 1);
  close();
  await settle();
  assert.equal(stopped, 1);
  assert.equal(workerExited, true, 'the worker must observe list cancellation and exit');
});
