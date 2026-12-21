import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composePosterRatingsParts } from '../../../src/application/composition/compose_poster_ratings';
import { RequestError, type QueryEngine } from '../../../src/application/ports/system/query_engine';
import { engine as queries } from '../../../src/infrastructure/system/query_engine';
import { dispatch } from '../../../src/infrastructure/system/dispatch';
import { engine as lifecycle } from '../../../src/infrastructure/system/machine';
import { signalChannel } from '../../../src/infrastructure/system/signal_channel';
import { scriptedSource } from './core';
import { entryRepository } from '../../fixtures/fakes/entry_repository';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';

const flags = { imdb: true, kp: true, enrich: true };
const card = (tmdbId: number) => ({ type: 'movie' as const, catalogId: null, tmdbId, catalog: null, imdb: null, kp: null });
const list = Array.from({ length: 20 }, (_, i) => card(i + 1));

function scenario(refusals: number, backend = queries, wait?: Promise<void>, empty = false) {
  const timers = manualScheduler();
  const events: string[] = [], calls: number[] = [];
  const metrics: Record<string, number> = {};
  let reads = 0, pulls = 0;
  const { service } = composePosterRatingsParts({
    lifecycle, queries: backend, openChannel: signalChannel,
    dispatch: capacity => {
      const pool = dispatch(capacity);
      return { async add(run) {
        if (pulls++ < refusals) throw new RequestError('failed');
        return pool.add(run);
      } };
    },
    repository: entryRepository({ read() { reads++; return null; } }),
    source: scriptedSource({ async fetch(media) { calls.push(Number(media.id)); if (wait) await wait; return empty ? {} : { imdb: 8, kp: 7 }; } }),
    clock: { now: () => 1 }, scheduler: timers.scheduler,
    diagnostics: { report(event) { events.push(event.code); }, measure(name) { metrics[name] = (metrics[name] ?? 0) + 1; } }, tmdbCatalogs: ['tmdb'],
  });
  return { service, timers, calls, events, metrics, reads: () => reads };
}

test('a dispatch outage spanning the whole preload window cannot strand the rest of the list', async () => {
  const app = scenario(5);
  const close = app.service.preload(list, flags);
  await settle();
  assert.equal(app.reads(), list.length);
  assert.ok(app.calls.includes(20));
  assert.equal(new Set(app.calls).size, app.calls.length);
  assert.equal(app.events.length, 5);
  close();
});

test('a refused visible refresh stops being pending and the same card can retry on update', async () => {
  const app = scenario(1);
  const plan = app.service.prepare(card(1), flags);
  const view = { show() {}, isCurrent: () => true };
  const first = plan.start(view);
  app.timers.advance(300);
  await settle();
  assert.equal(first.pending, false);
  assert.equal(plan.keeps(first), false);
  first.dispose();
  const next = app.service.prepare(card(1), flags).start(view);
  app.timers.advance(300);
  await settle();
  assert.deepEqual(app.calls, [1]);
  assert.equal(next.pending, false);
  next.dispose();
});

test('a query backend rejecting before work starts cannot monopolize either slot', async () => {
  let remaining = 2;
  const backend: QueryEngine = {
    ...queries,
    requests<K extends string | object, T>() {
      const pool = queries.requests<K, T>();
      return { ...pool, run(key: K, work: Parameters<typeof pool.run>[1]) {
        if (typeof key === 'object' && remaining-- > 0) return Promise.reject(new RequestError('failed'));
        return pool.run(key, work);
      } };
    },
  };
  const app = scenario(0, backend);
  const close = app.service.preload(list, flags);
  await settle();
  assert.equal(app.calls.length, 18);
  assert.ok(app.calls.includes(20));
  assert.deepEqual(app.events, ['ratings_lookup.failed', 'ratings_lookup.failed']);
  close();
});

test('a refused join cannot release a slot owned by an active native request', async () => {
  let joins = 0;
  const backend: QueryEngine = {
    ...queries,
    requests<K extends string | object, T>() {
      const pool = queries.requests<K, T>();
      return { ...pool, run(key: K, work: Parameters<typeof pool.run>[1]) {
        if (typeof key === 'object' && ++joins === 2) return Promise.reject(new RequestError('failed'));
        return pool.run(key, work);
      } };
    },
  };
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const app = scenario(0, backend, wait);
  const close = app.service.preload([card(1)], flags);
  await settle();
  const next = app.service.preload([card(1), card(2), card(3)], flags);
  await settle();
  const initial = app.calls.slice();
  release();
  await settle();
  assert.deepEqual(initial, [1, 2]);
  assert.deepEqual(app.calls, [1, 2, 3]);
  close();
  next();
});

test('sparse samples never count as route or source recovery', async () => {
  const app = scenario(0, queries, undefined, true);
  const close = app.service.preload(list, flags);
  await settle();
  assert.ok((app.metrics.prefetchProbes ?? 0) > 0);
  assert.equal(app.metrics.routeProbes, undefined);
  assert.equal(app.metrics.sourceProbes, undefined);
  close();
});

test('each useful preload counts once on a later visible display during the same batch', async () => {
  const app = scenario(0);
  const close = app.service.preload(list, flags);
  await settle();
  assert.equal(app.metrics.backgroundUseful, list.length);
  let visible = false;
  const target = { show() {}, isCurrent: () => true, priority: () => visible ? 'visible' as const : 'background' as const };
  const view = app.service.prepare(card(2), flags).start(target);
  assert.equal(app.metrics.backgroundViewed, undefined);
  visible = true;
  view.redraw();
  view.redraw();
  view.dispose();
  assert.equal(app.metrics.backgroundViewed, 1);
  close();
  app.service.prepare(card(3), flags).start(target).dispose();
  assert.equal(app.metrics.backgroundViewed, 1);
});

test('a rejected cancellation registration cannot keep the request slot occupied', async () => {
  const backend: QueryEngine = {
    ...queries,
    requests<K extends string | object, T>() {
      const pool = queries.requests<K, T>();
      let attempts = 0;
      return { ...pool, run(key: K, work: Parameters<typeof pool.run>[1]) {
        if (typeof key === 'object' && ++attempts <= 2) {
          return pool.run(key, () => work(() => { throw new RequestError('failed'); }));
        }
        return pool.run(key, work);
      } };
    },
  };
  const app = scenario(0, backend);
  const close = app.service.preload(list, flags);
  await settle();
  assert.equal(app.calls.length, 18);
  close();
});

test('a refused visibility timer still returns a disposable local view that can be rebound', async () => {
  const app = scenario(0);
  const schedule = app.timers.scheduler.after.bind(app.timers.scheduler);
  app.timers.scheduler.after = () => { throw new RequestError('failed'); };
  const plan = app.service.prepare(card(31), flags);
  const view = { show() {}, isCurrent: () => true };
  const initial = plan.start(view);
  assert.equal(initial.pending, false);
  assert.equal(plan.keeps(initial), false);
  initial.dispose();
  app.timers.scheduler.after = schedule;
  const next = plan.start(view);
  app.timers.advance(300);
  await settle();
  assert.deepEqual(app.calls, [31]);
  assert.deepEqual(app.events, ['ratings_lookup.failed']);
  next.dispose();
});
