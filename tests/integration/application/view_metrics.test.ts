import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrackPosterRatings, visibilityDelayMs } from '../../../src/application/use_cases/ratings/track_poster_ratings';
import type { TrackDependencies } from '../../../src/application/use_cases/ratings/track_dependencies';
import type { TitleRatings } from '../../../src/application/dto/title_ratings';
import { createRefreshTitleRatings } from '../../../src/application/use_cases/ratings/refresh_title_ratings';
import { RatingsSourceError } from '../../../src/application/ports/external/ratings_source';
import { defaultRatingsPolicy as policy } from '../../../src/domain/value_objects/ratings_policy';
import { RatedTitle } from '../../../src/domain/entities/rated_title';
import { flows } from '../../../src/application/session/flows';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { engine } from '../../../src/infrastructure/system/machine';
import { key, scores, titleFrom } from '../../fixtures/builders/media';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';

const media = key('movie', 1);
const input = { media, selection: { imdb: true, kp: true }, enrich: true, card: scores() };

function setup(changes: Partial<TrackDependencies> = {}) {
  const timers = manualScheduler();
  const events: string[] = [];
  let now = 0;
  let publish!: (value: ReturnType<typeof scores>) => void;
  const track = createTrackPosterRatings({
    createView: () => {
      const flow = flows(engine).createView();
      return { ...flow, send(event) { events.push(event); flow.send(event); }, stop() { events.push('stopped'); flow.stop(); } };
    },
    clock: { now: () => now }, scheduler: timers.scheduler, epoch: createCacheEpoch(), policy,
    diagnostics: { report(error) { events.push(error.code); }, measure(name, amount = 1) { events.push(name + '=' + amount); } },
    show: query => query.card, observe: async () => scores(),
    refresh: () => { events.push('refresh'); return () => {}; },
    displayed: key => events.push('viewed ' + key.id),
    titles: { peek: () => undefined, needsRecovery: () => false, hold(_key, listener) { publish = listener!; return () => {}; } },
    ...changes,
  });
  return { track, events, timers, send(at: number, value: ReturnType<typeof scores>) { now = at; publish(value); } };
}

test('first useful score latency is recorded once, including a zero start time and a single source', async () => {
  for (const start of [0, 100]) {
    const s = setup();
    const local = { ...input, enrich: false };
    const plan = s.track(local);
    assert.deepEqual(plan.preview(), scores());
    const view = { show() {}, isCurrent: () => true };
    const initial = plan.start(view);
    await settle();
    s.send(start, scores());
    initial.dispose();
    s.events.length = 0;
    const tracked = s.track(local).start(view);
    await settle();
    s.send(start + 10, scores(7));
    s.send(start + 16, scores(null, 9));
    tracked.dispose();
    assert.deepEqual(s.events, ['trackedTitles=1', 'LOCAL', 'firstScoreMs=10', 'firstScoreSamples=1',
      'viewed 1', 'viewed 1', 'CLOSE', 'stopped']);
  }
});

test('unidentified cards can show scores without warming a title or claiming a cache hit', () => {
  const s = setup();
  const plan = s.track({ ...input, media: null, card: scores(8) }, input);
  assert.deepEqual(plan.preview(), scores(8));
  plan.start({ show() {}, isCurrent: () => true }).dispose();
  assert.deepEqual(s.events, ['LOCAL', 'firstScoreMs=0', 'firstScoreSamples=1', 'CLOSE', 'stopped']);
});

test('a rebind drops duplicate inline scores but keeps new ones and retries provisional memory hits', () => {
  const known = titleFrom(media, { imdb: '9.0', kp: '7.0', expires: 100 });
  let provisional = false;
  const s = setup({ titles: { peek: () => known, needsRecovery: () => provisional, hold: () => () => {} } });
  const card = { ...input, card: scores(6) };
  assert.deepEqual(s.track({ ...input, card: scores(6, 8) }, card).preview(), scores(null, 8));
  const settled = s.track(card, card);
  assert.equal(settled.refreshes, false);
  settled.start({ show() {}, isCurrent: () => true }).dispose();
  assert.deepEqual(s.events, ['memoryHits=1', 'LOCAL', 'CLOSE', 'stopped']);
  provisional = true;
  assert.equal(s.track(card, card).refreshes, true);
  assert.deepEqual(setup().track(card, card).preview(), scores(6));
});

test('a disposed view releases the delayed hold and cannot refresh after the observation completes', async () => {
  let complete!: (value: ReturnType<typeof scores>) => void, releases = 0, checks = 0;
  const s = setup({
    observe: () => new Promise(resolve => { complete = resolve; }),
    refresh: Object.assign(() => { throw Error('late refresh'); }, { hold: () => () => { releases++; } }),
    covers: () => { checks++; return true; },
  });
  const view = s.track(input).start({ show() {}, isCurrent: () => true });
  s.timers.advance(visibilityDelayMs);
  view.dispose();
  assert.equal(releases, 1);
  complete(scores());
  await settle();
  assert.equal(checks, 0);
  assert.equal(releases, 1);
});

test('a covered card without a priority stays visible and a refused timer tolerates a missing hold', async () => {
  const s = setup({ covers: () => true });
  const view = s.track(input).start({ show() {}, isCurrent: () => true });
  s.timers.advance(visibilityDelayMs);
  await settle();
  assert.ok(s.events.includes('refresh'));
  assert.ok(!s.events.includes('view.failed'));
  view.dispose();
  const failed = setup({ scheduler: { after() { throw Error('unavailable'); } } });
  failed.track(input).start({ show() {}, isCurrent: () => true }).dispose();
  assert.ok(failed.events.includes('ratings_lookup.failed'));
});

test('refresh metrics distinguish scores, empty results, abandoned failures, cancellation and throttling', async () => {
  for (const kind of ['score', 'empty', 'abandoned', 'cancelled', 'rate_limited', 'stop'] as const) {
    let now = 41, active = true;
    const events: string[] = [];
    const title = RatedTitle.unseen(media);
    let work!: Promise<TitleRatings>;
    const refresh = createRefreshTitleRatings({
      clock: { now: () => now }, policy, epoch: createCacheEpoch(),
      diagnostics: { report(e) { events.push(e.code); }, measure(metric, value = 1) { events.push(metric + '=' + value); } },
      titles: { acquire: async () => title, current: () => title, save() { events.push('write'); } },
      source: { provides: ['imdb', 'kp'], async fetch(_key, register) {
        if (kind === 'abandoned') { active = false; throw Error('offline'); }
        if (kind === 'rate_limited' || kind === 'cancelled') throw new RatingsSourceError(kind);
        if (kind === 'stop') register!(() => events.push('stopped'));
        return kind === 'empty' ? scores() : scores(8);
      } },
      queue: { subscribe(_media, _listener, run) {
        now += 6;
        work = run(() => active, stop => { stop(); return () => {}; });
        return () => {};
      } },
    });
    refresh(media, () => {});
    await work;
    const expected = {
      score: ['withScores=1', 'write'], empty: ['emptyResponses=1', 'write'],
      abandoned: ['ratings_source.failed'], cancelled: [], rate_limited: [], stop: ['cancelled=1', 'stopped'],
    };
    assert.deepEqual(events, ['queueMs=6', 'queueSamples=1', ...expected[kind]], kind);
    assert.equal(title.lookupVerdict(now, policy), kind === 'score' || kind === 'empty' ? 'fresh' : 'due');
  }
});

test('a rebind that loses its identity never reads a null media key', () => {
  const lookups: string[] = [];
  const s = setup({ titles: { peek(key) { lookups.push(key.id); return undefined; }, needsRecovery: () => false, hold: () => () => {} } });
  s.track({ ...input, media: null }, input);
  assert.deepEqual(lookups, []);
});

test('priority callbacks keep the view receiver on display and refresh', async () => {
  const calls: string[] = [];
  const s = setup({
    displayed: (_key, priority) => calls.push('display:' + priority!()),
    refresh: (_key, _output, priority) => {
      calls.push('refresh:' + priority!());
      return () => {};
    },
  });
  const view = { rank: 'visible' as const, show() {}, isCurrent: () => true,
    priority() { return this?.rank; } };
  const tracked = s.track({ ...input, card: scores(8) }).start(view);
  s.timers.advance(visibilityDelayMs);
  await settle();
  tracked.dispose();
  assert.deepEqual(calls, ['display:visible', 'refresh:visible']);
});

test('refusing a timer followed by disposal releases a delayed hold once', () => {
  let released = 0;
  const s = setup({
    scheduler: { after() { throw Error('unavailable'); } },
    refresh: Object.assign(() => () => {}, { hold: () => () => { released++; } }),
  });
  const tracking = s.track(input).start({ show() {}, isCurrent: () => true });
  assert.equal(released, 1);
  tracking.dispose();
  assert.equal(released, 1);
});

test('forwarded queue methods run on the queue that owns the subscription', () => {
  const calls: string[] = [];
  const queue = {
    subscribe() { return () => {}; },
    hold() { calls.push(this === queue ? 'hold' : 'wrong receiver'); return () => {}; },
    joinRunning() { calls.push(this === queue ? 'join' : 'wrong receiver'); return undefined; },
  };
  const refresh = createRefreshTitleRatings({
    clock: { now: () => 1 }, policy, epoch: createCacheEpoch(), diagnostics: { report() {} }, queue,
    titles: { acquire: async () => RatedTitle.unseen(media), current: () => undefined, save() {} },
    source: { provides: ['imdb'], fetch: async () => scores(7) },
  });
  refresh.hold!(media)();
  refresh.joinRunning!(media, () => {});
  assert.deepEqual(calls, ['hold', 'join']);
});
