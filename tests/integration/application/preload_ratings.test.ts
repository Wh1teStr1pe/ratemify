import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CardRatingsInput } from '../../../src/application/contracts/poster_ratings';
import { key, scores } from '../../fixtures/builders/media';
import { createCore } from './core';
import { entryRepository, memoryRepository } from '../../fixtures/fakes/entry_repository';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';

const preferences = { imdb: true, kp: true, enrich: true };
const card = (id: number, extra: Partial<CardRatingsInput> = {}): CardRatingsInput => ({
  type: 'movie', catalogId: id, catalog: 'cub', tmdbId: null, imdb: null, kp: null, ...extra,
});

test('preload joins complementary duplicate scores and keeps film and series IDs separate', async () => {
  const calls: string[] = [];
  const storage = memoryRepository();
  const app = createCore(storage.repository, { async fetch(media) {
    calls.push(media.type + ':' + media.id);
    return { imdb: 9, kp: 7 };
  } }, () => 1000);
  app.service.preload([
    card(1, { imdb: 8 }), card(1, { kp: 6 }), card(1, { type: 'tv' }), card(1, { type: 'tv' }),
    card(0), card(2, { catalog: 'other' }), card(3, { catalog: 'other', tmdbId: 7 }), card(7),
  ], preferences);
  await settle();
  assert.deepEqual(calls, ['tv:1', 'movie:7']);
  assert.deepEqual(app.peek(key('movie', 1)), scores(8, 6));
  assert.deepEqual(app.peek(key('tv', 1)), scores(9, 7));
  assert.equal(storage.writes(), 3);
});

test('a preload respects disabled settings, fresh and negative cache hits, and network retry windows', async () => {
  const storage = memoryRepository({
    'movie:1': { imdb: '7.5', kp: '8.0', expires: 5000 },
    'movie:2': { imdb: null, kp: null, expires: 5000 },
    'movie:3': { imdb: '6.5', kp: null, expires: 0, retryAfter: 5000 },
  });
  const calls: string[] = [];
  const app = createCore(storage.repository, { async fetch(media) {
    calls.push(media.id);
    throw new Error('offline');
  } }, () => 1000);
  app.service.preload([], preferences);
  app.service.preload([card(4)], { ...preferences, enrich: false });
  app.service.preload([card(5)], { ...preferences, imdb: false, kp: false });
  app.service.preload([card(6, { imdb: 8 })], { ...preferences, kp: false });
  app.service.preload([card(1), card(2), card(3), card(7, { imdb: 7 })], preferences);
  await settle();
  app.service.preload([card(7)], preferences);
  await settle();
  assert.deepEqual(calls, ['7']);
  assert.deepEqual(app.peek(key('movie', 1)), scores(7.5, 8));
  assert.deepEqual(app.peek(key('movie', 3)), scores(6.5));
  assert.deepEqual(app.peek(key('movie', 7)), scores(7));
  assert.equal(storage.entries.get('movie:7')?.retryAfter, 301000);
});

test('leaving a batch drops its queue but a poster still waiting on the same lookup gets the result', async () => {
  const timers = manualScheduler();
  const calls: string[] = [];
  const replies: (() => void)[] = [];
  const app = createCore(entryRepository(), { async fetch(media) {
    calls.push(media.id);
    await new Promise<void>(resolve => replies.push(resolve));
    return { imdb: 9 };
  } }, () => 1000, timers.scheduler);
  const cancel = app.service.preload(Array.from({ length: 50 }, (_, i) => card(i + 1)), preferences);
  await settle();
  assert.deepEqual(calls, ['1', '2']);
  const shown: (string | null)[] = [];
  const view = app.service.prepare(card(2), preferences).start({
    isCurrent: () => true, show: ratings => shown.push(ratings.imdb),
  });
  timers.advance(300);
  await settle();
  cancel();
  replies.forEach(reply => reply());
  await settle();
  assert.deepEqual(calls, ['1', '2']);
  assert.equal(shown[shown.length - 1], '9.0');
  view.dispose();
});

test('leaving during the stored read prevents a later request and reset rejects in-flight results', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const app = createCore(entryRepository({ read: async () => { await gate; return null; } }),
    { async fetch() { calls++; return {}; } }, () => 1000);
  const stop = app.service.preload([card(1)], preferences);
  await settle();
  stop();
  release();
  await settle();
  assert.equal(calls, 0);

  const storage = memoryRepository();
  let reply!: () => void;
  const next = createCore(storage.repository, { async fetch() {
    await new Promise<void>(resolve => { reply = resolve; });
    return { imdb: 8, kp: 7 };
  } }, () => 1000);
  next.service.preload([card(2)], preferences);
  await settle();
  await next.service.clear();
  reply();
  await settle();
  assert.equal(storage.entries.size, 0);
  assert.deepEqual(next.peek(key('movie', 2)), scores());
});
