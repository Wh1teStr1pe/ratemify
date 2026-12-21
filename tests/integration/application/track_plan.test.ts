import type { TrackDependencies } from '../../../src/application/use_cases/ratings/track_dependencies';
import { flows } from '../../../src/application/session/flows';
import { engine } from '../../../src/infrastructure/system/machine';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TitleRatings } from '../../../src/application/dto/title_ratings';
import { createTrackPosterRatings, visibilityDelayMs } from '../../../src/application/use_cases/ratings/track_poster_ratings';
import { defaultRatingsPolicy } from '../../../src/domain/value_objects/ratings_policy';
import { key, scores } from '../../fixtures/builders/media';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';

const media = key('movie', 1);
const both = { imdb: true, kp: true };

function track(overrides: Partial<TrackDependencies> = {}) {
  const timers = manualScheduler();
  const calls: string[] = [];
  const deps: TrackDependencies = {
    createView: flows(engine).createView,
    titles: { peek: () => undefined, needsRecovery: () => false, hold: () => () => {} },
    epoch: { ticket: () => ({ valid: () => true }) },
    clock: { now: () => 0 }, policy: defaultRatingsPolicy, scheduler: timers.scheduler, diagnostics: { report: () => {} },
    show: () => { calls.push('show'); return { imdb: '7.0', kp: null }; },
    observe: async () => { calls.push('observe'); return { imdb: '7.0', kp: '6.0' }; },
    refresh: (_media, output) => { calls.push('refresh'); void output({ imdb: '8.0', kp: '6.5' }); return () => {}; },
    ...overrides,
  };
  return { plan: createTrackPosterRatings(deps), timers, calls };
}

test('a query without a title shows the card and does no other work', async () => {
  const { plan, timers, calls } = track();
  const shown: TitleRatings[] = [];
  const tracking = plan({ media: null, card: scores(7), selection: both, enrich: true }).start({ show: r => shown.push(r), isCurrent: () => true });
  await settle(); timers.runDue(); await settle();
  assert.deepEqual([calls, shown.length, tracking.pending], [['show'], 1, false]);
});

test('a title is observed at once and refreshed after the visibility delay, drawing only enabled sources', async () => {
  const { plan, timers, calls } = track();
  const shown: TitleRatings[] = [];
  const query = plan({ media, card: scores(7), selection: { imdb: true, kp: false }, enrich: true });
  const tracking = query.start({ show: r => shown.push(r), isCurrent: () => true });
  await settle();
  assert.deepEqual(calls, ['show', 'observe']);
  timers.advance(visibilityDelayMs);
  await settle();
  assert.deepEqual(calls, ['show', 'observe', 'refresh']);
  assert.deepEqual(shown.slice(1), [{ imdb: '7.0', kp: null }, { imdb: '8.0', kp: null }]);
  assert.equal(tracking.pending, false);
});

test('a plan keeps a pending tracking, and without a refresh keeps any tracking', () => {
  const { plan } = track();
  const refreshing = plan({ media, card: scores(), selection: both, enrich: true });
  const reading = plan({ media, card: scores(), selection: both, enrich: false });
  const pending = { pending: true, redraw() {}, dispose() {} };
  const done = { ...pending, pending: false };
  assert.deepEqual([refreshing.keeps(pending), refreshing.keeps(done), reading.keeps(done)], [true, false, true]);
});

// Records what a tracking releases, so each test can see what disposing it undoes.
function releasing(overrides: Partial<TrackDependencies> = {}) {
  const timers = manualScheduler();
  const log: string[] = [];
  const deps: TrackDependencies = {
    createView: flows(engine).createView,
    titles: { peek: () => undefined, needsRecovery: () => false, hold: () => () => { log.push('release'); } },
    epoch: { ticket: () => ({ valid: () => true }) },
    clock: { now: () => 0 }, policy: defaultRatingsPolicy, scheduler: {
      after(ms, run) { const cancel = timers.scheduler.after(ms, run); return () => { log.push('timer cancelled'); cancel(); }; },
    }, diagnostics: { report: event => { log.push('diag ' + event.code); } },
    show: () => ({ imdb: null, kp: null }),
    observe: async () => ({ imdb: null, kp: null }),
    refresh: () => () => { log.push('refresh cancelled'); },
    ...overrides,
  };
  return { plan: createTrackPosterRatings(deps), timers, log };
}

test('disposing a tracking releases its hold on the title', async () => {
  const { plan, log } = releasing();
  const tracking = plan({ media, card: scores(), selection: both, enrich: false }).start({ show: () => {}, isCurrent: () => true });
  await settle();
  tracking.dispose();
  assert.deepEqual(log, ['release']);
});

test('disposing after the refresh was requested cancels it', async () => {
  const { plan, timers, log } = releasing();
  const tracking = plan({ media, card: scores(), selection: both, enrich: true }).start({ show: () => {}, isCurrent: () => true });
  await settle();
  timers.advance(visibilityDelayMs);
  await settle();
  tracking.dispose();
  assert.ok(log.includes('refresh cancelled'), log.join());
});

test('disposing before the delay cancels the timer', async () => {
  const { plan, log } = releasing();
  const tracking = plan({ media, card: scores(), selection: both, enrich: true }).start({ show: () => {}, isCurrent: () => true });
  tracking.dispose();
  assert.ok(log.includes('timer cancelled'), log.join());
});

test('a view that throws is reported as view.failed', async () => {
  const { plan, log } = releasing();
  plan({ media: null, card: scores(7), selection: both, enrich: true }).start({ show: () => { throw new Error('detached'); }, isCurrent: () => true });
  await settle();
  assert.ok(log.includes('diag view.failed'), log.join());
});

test('a reset between scheduling and the delay prevents the lookup', async () => {
  let valid = true;
  let refreshes = 0;
  const { plan, timers } = releasing({
    epoch: { ticket: () => { const issued = valid; return { valid: () => issued && valid }; } },
    refresh: () => { refreshes++; return () => {}; },
  });
  plan({ media, card: scores(), selection: both, enrich: true }).start({ show: () => {}, isCurrent: () => true });
  await settle();
  valid = false;
  timers.advance(visibilityDelayMs);
  await settle();
  assert.equal(refreshes, 0);
});

test('a refresh that finishes after the view moved on is not drawn, and the tracking is no longer pending', async () => {
  // The same refresh is drawn while the view is current, so only the move skips the drawing.
  const finished = async (currentAtFinish: boolean) => {
    let finish!: (ratings: TitleRatings) => unknown;
    const { plan, timers } = track({ refresh: (_media, output) => { finish = output; return () => {}; } });
    const shown: TitleRatings[] = [];
    let current = true;
    const tracking = plan({ media, card: scores(7), selection: both, enrich: true }).start({ show: r => shown.push(r), isCurrent: () => current });
    await settle();
    timers.advance(visibilityDelayMs);
    await settle();
    const before = shown.length;
    current = currentAtFinish;
    await finish({ imdb: '9.0', kp: '8.0' });
    await settle();
    return [shown.length - before, tracking.pending];
  };
  assert.deepEqual(await finished(false), [0, false]);
  assert.deepEqual(await finished(true), [1, false]);
});

test('a view invalidated during a delayed read cannot start CUB', async () => {
  let resolve!: (value: TitleRatings) => void;
  let current = true;
  const { plan, timers, calls } = track({
    observe: () => new Promise<TitleRatings>(ok => { resolve = ok; }),
  });
  const tracking = plan({ media, card: scores(), selection: both, enrich: true }).start({
    show() {}, isCurrent: () => current,
  });
  timers.advance(visibilityDelayMs);
  current = false;
  resolve(scores());
  await settle();
  assert.equal(calls.includes('refresh'), false);
  assert.equal(tracking.pending, false);
});

test('a detached view whose current check throws releases its remaining work', async () => {
  const { plan, timers, log } = releasing();
  let detached = false;
  const tracking = plan({ media, card: scores(), selection: both, enrich: true }).start({
    show() {}, isCurrent() { if (detached) throw Error('recycled'); return true; },
  });
  await settle();
  detached = true;
  timers.advance(visibilityDelayMs);
  assert.equal(tracking.pending, false);
  assert.equal(log.filter(entry => entry === 'diag view.failed').length, 1);
});

test('a priority callback that fails on a covered title cannot strand its view', async () => {
  const errors: string[] = [];
  const { plan, timers, calls } = track({ covers: () => true, diagnostics: { report(e) { errors.push(e.code); } } });
  const view = plan({ media, card: scores(), selection: both, enrich: true }).start({
    isCurrent: () => true, show() {}, priority() { throw Error('detached'); },
  });
  timers.runDue();
  await settle();
  assert.equal(view.pending, false);
  assert.ok(calls.includes('refresh'));
  assert.deepEqual(errors, ['view.failed']);
  view.dispose();
});

test('a view disposed while checking priority cannot subscribe after its close', async () => {
  const { plan, timers, calls } = track({ covers: () => true });
  const view = plan({ media, card: scores(), selection: both, enrich: true }).start({
    isCurrent: () => true, show() {}, priority() { view.dispose(); return 'visible'; },
  });
  timers.runDue();
  await settle();
  assert.ok(!calls.includes('refresh'));
});
