import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { preloadScope } from '../../../src/application/session/preload_scope';
import { prefetchWindow } from '../../../src/application/use_cases/ratings/prefetch_window';
import { createAdmission } from '../../../src/application/session/lookup_admission';
import { flows } from '../../../src/application/session/flows';
import { engine } from '../../../src/infrastructure/system/machine';
import { mediaKeyId } from '../../../src/domain/value_objects/media_key';
import { key } from '../../fixtures/builders/media';
import { settle } from '../../fixtures/fakes/manual_scheduler';

test('closed batches reject late work even after another owner appears', () => {
  let views = 0, stops = 0;
  const title = key('movie', 2);
  const scope = preloadScope(createCacheEpoch(), { report() {}, measure() { views++; } }, { now: () => 1 });
  const a = scope.open(new Set());
  a.warmed(title);
  scope.displayed(title, () => { throw Error('detached'); });
  assert.equal(views, 0);
  scope.displayed(title, () => { a.close(); return 'visible'; });
  a.close();
  a.add(() => { stops++; });
  a.warmed(title);
  scope.displayed(title);
  assert.deepEqual([views, stops], [0, 1]);
});

test('a failed speculative read still allows later work and reports exactly once', async () => {
  const log: string[] = [];
  prefetchWindow([1, 2, 3, 4, 5], { report(event) { log.push(event.code); } }, () => false)
    .start(async item => { if (item === 1) throw Error('failed'); log.push(String(item)); }, () => true, false);
  await settle();
  assert.deepEqual(log.sort(), ['2', '3', '4', '5', 'ratings_lookup.failed']);
});

test('a stale withdrawal cannot remove a new reservation and an invalid priority is downgraded once', () => {
  let failures = 0;
  const admission = createAdmission({ report() { failures++; } }, flows(engine).createJob, () => ({ add: () => new Promise(() => {}) }));
  const id = mediaKeyId(key('movie', 7));
  const old = admission.reserve(id, () => 'visible');
  admission.discard(old.task);
  const next = admission.reserve(id, () => { throw Error('detached'); });
  admission.discard(old.task);
  assert.equal(admission.current(id), next.task);
  for (let n = 0; n < 2; n++) assert.equal(next.task.listeners.get(next.entry)!(), 'background');
  assert.equal(failures, 1);
  const detail = admission.reserve(mediaKeyId(key('movie', 8)), () => 'detail');
  admission.preferDetail(detail.task, () => false);
  assert.equal(detail.task.flow.state(), 'queued');
  admission.clear();
});

import { createPreloadRatings } from '../../../src/application/use_cases/ratings/preload_ratings';
import { defaultRatingsPolicy, cardSeedFreshness, lookupFreshness } from '../../../src/domain/value_objects/ratings_policy';
import { noRatings } from '../../../src/domain/value_objects/ratings';
import { toDisplayedRatings } from '../../../src/application/mappers/displayed_ratings_mapper';

test('a replacement list takes a background lease while its inline observation completes', async () => {
  const clock = { now: () => 1 };
  const events: string[] = [];
  const preload = createPreloadRatings({ peek: () => undefined, needsRecovery: () => false },
    async () => noRatings, Object.assign(() => { throw Error('duplicate'); }, {
      joinRunning(_id: unknown, notify: (data: typeof noRatings) => void, priority?: () => string) {
        events.push(priority!());
        notify(noRatings);
        return () => { events.push('released'); };
      },
    }), preloadScope(createCacheEpoch(), { report() {} }, clock), clock, defaultRatingsPolicy,
    { report(e) { events.push(e.code); } });
  const stop = preload([{ media: key('movie', 3), selection: { imdb: true, kp: true }, enrich: true, card: noRatings }]);
  await settle();
  stop();
  assert.deepEqual(events, ['background', 'released']);
});

test('invalid moments cannot mark a score fresh and omitted inline data leaves both sources unknown', () => {
  assert.equal(cardSeedFreshness(defaultRatingsPolicy, NaN).expiresAt, 0);
  assert.equal(lookupFreshness(defaultRatingsPolicy, noRatings, Infinity).expiresAt, 0);
  assert.deepEqual(toDisplayedRatings(noRatings), noRatings);
});
