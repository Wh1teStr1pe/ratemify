import { test } from 'node:test';
import assert from 'node:assert/strict';
import { key, titleFrom } from '../../fixtures/builders/media';
import { createCore } from './core';
import { memoryRepository } from '../../fixtures/fakes/entry_repository';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';

test('leaving during visibility delay ends pending status and all work of the old view', async () => {
  const timers = manualScheduler();
  let requests = 0;
  const { service } = createCore(memoryRepository().repository, {
    async fetch() { requests++; return { imdb: 8 }; },
  }, () => 1, timers.scheduler);
  const plan = service.prepare({ type: 'movie', tmdbId: 42, catalogId: null, catalog: null, imdb: null, kp: null },
    { imdb: true, kp: true, enrich: true });
  const track = plan.start({ show() {}, isCurrent: () => true });
  assert.equal(track.pending, true);
  track.dispose();
  track.dispose();
  timers.runDue();
  await settle();
  assert.deepEqual([track.pending, requests], [false, 0]);
});

test('a nested observation cannot roll back either of the other posters to an older score', () => {
  const app = createCore(memoryRepository().repository, { async fetch() { return {}; } }, () => 1);
  const movie = key('movie', 42);
  const save = (imdb: string) => app.store.save(titleFrom(movie, { imdb, kp: null, expires: 10 }));
  const a: unknown[] = [], b: unknown[] = [];
  const first = app.store.hold(movie, r => a.push(r.imdb));
  const nested = app.store.hold(movie, r => { if (r.imdb === '7.0') save('9.0'); });
  const last = app.store.hold(movie, r => b.push(r.imdb));
  save('7.0');
  assert.deepEqual([a, b], [['7.0', '9.0'], ['7.0', '9.0']]);
  assert.equal(app.peek(movie).imdb, '9.0');
  first(); nested(); last();
});

test('a different title updated from inside delivery still reaches its observers', () => {
  const app = createCore(memoryRepository().repository, { async fetch() { return {}; } }, () => 1);
  const a = key('movie', 42), b = key('tv', 42);
  const seen: unknown[] = [];
  const first = app.store.hold(a, () => {
    app.store.save(titleFrom(b, { imdb: '9.0', kp: null, expires: 10 }));
  });
  const second = app.store.hold(b, value => seen.push(value.imdb));
  app.store.save(titleFrom(a, { imdb: '7.0', kp: null, expires: 10 }));
  assert.deepEqual(seen, ['9.0']);
  first(); second();
});
