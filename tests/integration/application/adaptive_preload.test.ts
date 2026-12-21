import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from './core';
import { entryRepository } from '../../fixtures/fakes/entry_repository';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';
import { key, scores } from '../../fixtures/builders/media';

const flags = { imdb: true, kp: true, enrich: true };
const card = (tmdbId: number) => ({ type: 'movie' as const, catalogId: null, tmdbId, catalog: null, imdb: null, kp: null });
const list = Array.from({ length: 70 }, (_, i) => card(i + 1));

test('a batch limits outstanding disk reads and admits no later work after leaving', async () => {
  let reads = 0, calls = 0;
  let finish!: () => void;
  const gate = new Promise<void>(ok => { finish = ok; });
  const app = createCore(entryRepository({ async read() { reads++; await gate; return null; } }),
    { async fetch() { calls++; return {}; } }, () => 1);
  const close = app.service.preload(list, flags);
  await settle();
  const outstanding = reads;
  close();
  finish();
  await settle();
  assert.ok(outstanding > 0 && outstanding <= 8, 'pending reads: ' + outstanding);
  assert.deepEqual([reads, calls], [outstanding, 0]);
});

test('distant empty results reduce work but a visible viewer can always fetch a skipped key', async () => {
  const timers = manualScheduler();
  const calls: number[] = [];
  const app = createCore(entryRepository(), { async fetch(media) { calls.push(Number(media.id)); return {}; } },
    () => 1, timers.scheduler);
  const stop = app.service.preload(list, flags);
  await settle();
  assert.ok(calls.length >= 8 && calls.length < 35, 'attempts: ' + calls.length);
  const skipped = list.find(c => !calls.includes(c.tmdbId))!;
  const plan = app.service.prepare(skipped, flags);
  const offscreen = plan.start({ show() {}, isCurrent: () => true, priority: () => 'background' });
  timers.advance(300); await settle();
  assert.ok(!calls.includes(skipped.tmdbId));
  offscreen.dispose();
  const view = app.service.prepare(skipped, flags).start({ show() {}, isCurrent: () => true, priority: () => 'visible' });
  timers.advance(300); await settle();
  assert.equal(calls.filter(n => n === skipped.tmdbId).length, 1);
  view.dispose(); stop();
});

test('a productive probe resumes skipped titles and preserves newer observations', async () => {
  const calls: number[] = [];
  const app = createCore(entryRepository(), { async fetch(media) {
    calls.push(Number(media.id)); return Number(media.id) > 18 ? { imdb: 8.3, kp: 7.9 } : {};
  } }, () => 1);
  const stop = app.service.preload(list, flags);
  await settle();
  assert.equal(new Set(calls).size, 70);
  assert.equal(calls.length, 70);
  assert.ok(calls.some((id, i) => id !== i + 1), 'the probe should skip ahead');
  assert.equal(app.peek(key('movie', 19)).imdb, '8.3');
  stop();
});

test('a clear prevents the rest of a pending list from warming the next epoch', async () => {
  let reads = 0;
  const app = createCore(entryRepository({ read() { reads++; return null; } }), { async fetch() { return {}; } }, () => 1);
  app.service.preload(list, flags);
  await app.clear();
  await settle();
  assert.ok(reads <= 8);
  assert.equal(app.peek(key('movie', 70)).imdb, null);
});

test('a later poster wins when its older list snapshot is still waiting for the read window', async () => {
  let resume!: () => void;
  const gate = new Promise<void>(ok => { resume = ok; });
  const app = createCore(entryRepository(), {
    async fetch() { await gate; return { kp: 7.5 }; },
  }, () => 1);
  const stop = app.service.preload([...list.slice(0, 10), { ...card(11), imdb: 7 }], flags);
  await settle();
  const id = key('movie', 11);
  await app.observe(id, scores(9));
  resume();
  await settle();
  assert.equal(app.peek(id).imdb, '9.0');
  stop();
});

test('sparse sampling still records inline scores from skipped parts of a list', async () => {
  const app = createCore(entryRepository(), { async fetch() { return {}; } }, () => 1);
  const stop = app.service.preload(list.map(c => c.tmdbId >= 25 ? { ...c, imdb: 8, kp: 7 } : c), flags);
  await settle();
  for (let id = 25; id <= 70; id++) assert.equal(app.peek(key('movie', id)).imdb, '8.0');
  stop();
});

test('moving faster than the first useful answer reduces speculative reads until the new list produces scores', async () => {
  let now = 0, reads = 0;
  let resume!: () => void;
  let gate = new Promise<void>(ok => { resume = ok; });
  const calls: number[] = [];
  const app = createCore(entryRepository({ read() { reads++; return null; } }), {
    async fetch(media) { calls.push(Number(media.id)); await gate; return { imdb: 8, kp: 7 }; },
  }, () => now);
  const first = app.service.preload([card(100)], flags);
  await settle();
  now = 500;
  resume();
  await settle();
  first();
  now = 1000;
  const second = app.service.preload([card(101)], flags);
  await settle();
  second();
  now = 1050;
  reads = 0;
  gate = new Promise<void>(ok => { resume = ok; });
  const close = app.service.preload(list, flags);
  await settle();
  const initial = reads;
  now = 1600;
  resume();
  await settle();
  assert.equal(initial, 2);
  assert.equal(reads, 70);
  assert.equal(new Set(calls).size, 72);
  close();
  await app.clear();
  reads = 0;
  gate = new Promise<void>(ok => { resume = ok; });
  const next = app.service.preload(list, flags);
  await settle();
  const afterClear = reads;
  next();
  resume();
  await settle();
  assert.equal(afterClear, 4);
});
