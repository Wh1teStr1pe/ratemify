import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CardRatingsInput, DisplayPreferences, DisplayedRatings, PosterRatingsService } from '../../../src/application/contracts/poster_ratings';
import { visibilityDelayMs } from '../../../src/application/use_cases/ratings/track_poster_ratings';
import { createCore } from './core';
import { entryRepository, memoryRepository } from '../../fixtures/fakes/entry_repository';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';

const day = 86_400_000;

function card(type: 'movie' | 'tv', id: string | number, imdb: string | number | null, kp: string | number | null): CardRatingsInput {
  return { type, tmdbId: null, catalogId: id, catalog: null, imdb, kp };
}

// Starts a view, lets its stored ratings load, passes the visibility delay and lets any refresh finish.
async function present(service: PosterRatingsService, timers: ReturnType<typeof manualScheduler>, input: CardRatingsInput, preferences: DisplayPreferences) {
  const plan = service.prepare(input, preferences);
  const shown: DisplayedRatings[] = [];
  plan.start({ show: ratings => shown.push(ratings), isCurrent: () => true });
  await settle();
  timers.runDue();
  await settle();
  return { plan, shown, last: shown[shown.length - 1] };
}

test('a view combines normalized card scores with enabled stored scores', async () => {
  const timers = manualScheduler();
  const core = createCore(entryRepository({
    read(key) {
      assert.equal(key, 'movie:42');
      return { imdb: '7.1', kp: '9.0', expires: 5000 };
    },
  }), { async fetch() { throw new Error('Unexpected request'); } }, () => 0, timers.scheduler);
  const input = card('movie', 42, '8,1', null);
  const preferences = { imdb: true, kp: true, enrich: false };
  const first = await present(core.service, timers, input, preferences);
  assert.deepEqual(first.shown, [{ imdb: '8.1', kp: null }, { imdb: '8.1', kp: '9.0' }]);
  assert.equal(first.plan.refreshes, false);
  const imdbOff = await present(core.service, timers, input, { ...preferences, imdb: false });
  assert.deepEqual(imdbOff.shown, [{ imdb: null, kp: '9.0' }]);
});

test('enrichment shows fetched scores and respects a card score during refresh', async () => {
  const timers = manualScheduler();
  let calls = 0;
  const core = createCore(entryRepository(), {
    async fetch() { calls++; return { imdb: '7.0', kp: '9.0' }; },
  }, () => 0, timers.scheduler);
  const input = card('tv', '42', 8.1, null);
  const preferences = { imdb: true, kp: true, enrich: true };
  const enriched = await present(core.service, timers, input, preferences);
  assert.equal(enriched.plan.refreshes, true);
  assert.deepEqual(enriched.last, { imdb: '8.1', kp: '9.0' });
  assert.equal(calls, 1);
  const kpOff = await present(core.service, timers, input, { ...preferences, kp: false });
  assert.deepEqual(kpOff.shown, [{ imdb: '8.1', kp: null }]);
  assert.equal(kpOff.plan.refreshes, false);
});

test('card ratings survive restart, refresh on expiry and do not roll back on redraw', async () => {
  const timers = manualScheduler();
  const storage = memoryRepository();
  let calls = 0;
  let time = 100;
  const start = () => createCore(storage.repository, {
    async fetch() { calls++; return { imdb: '8.4', kp: '7.5' }; },
  }, () => time, timers.scheduler).service;
  const preferences = { imdb: true, kp: true, enrich: true };
  const input = card('movie', 42, '8.1', '7.5');
  let service = start();
  const show = async (value: CardRatingsInput) => (await present(service, timers, value, preferences)).last;
  await show(input);
  service = start();
  time += 6 * day;
  assert.deepEqual(await show({ ...input, imdb: null, kp: null }), { imdb: '8.1', kp: '7.5' });
  await show(input);
  assert.equal(storage.writes(), 1);
  assert.equal(calls, 0);
  time += day;
  assert.deepEqual(await show(input), { imdb: '8.4', kp: '7.5' });
  assert.deepEqual(await show(input), { imdb: '8.4', kp: '7.5' });
  assert.deepEqual(await show({ ...input, kp: '7.6' }), { imdb: '8.4', kp: '7.6' });
  assert.equal(calls, 1);
});

test('a card with the only enabled score checks CUB on expiry or when its missing score is enabled', async () => {
  const timers = manualScheduler();
  let calls = 0;
  let time = 10;
  const core = createCore(entryRepository(), {
    async fetch() { calls++; return { imdb: '8.4', kp: '7.5' }; },
  }, () => time, timers.scheduler);
  const show = async (id: number, kp: boolean) =>
    (await present(core.service, timers, card('tv', id, '8.0', null), { imdb: true, kp, enrich: true })).last;
  assert.deepEqual(await show(12, false), { imdb: '8.0', kp: null });
  assert.equal(calls, 0);
  assert.deepEqual(await show(12, true), { imdb: '8.0', kp: '7.5' });
  await show(13, false);
  time += 7 * day;
  assert.deepEqual(await show(13, false), { imdb: '8.4', kp: null });
  assert.equal(calls, 2);
});

test('refresh reuses a cold disk lookup and prefers any newer in-memory title', async () => {
  const timers = manualScheduler();
  let reads = 0;
  let calls = 0;
  const core = createCore(entryRepository({ read: () => { reads++; return null; } }), {
    async fetch() { calls++; return { imdb: '8.0', kp: '7.2' }; },
  }, () => 100, timers.scheduler);
  const preferences = { imdb: true, kp: true, enrich: true };
  assert.deepEqual((await present(core.service, timers, card('movie', 42, null, null), preferences)).last, { imdb: '8.0', kp: '7.2' });
  assert.equal(reads, 1);
  const blank: DisplayedRatings[] = [];
  core.service.prepare(card('movie', 43, null, null), preferences).start({ show: ratings => blank.push(ratings), isCurrent: () => true });
  await settle();
  core.service.prepare(card('movie', 43, 8.5, 7.9), preferences).start({ show: () => {}, isCurrent: () => true });
  await settle();
  timers.runDue();
  await settle();
  assert.deepEqual(blank[blank.length - 1], { imdb: '8.5', kp: '7.9' });
  assert.equal(calls, 1);
});

test('work prepared before a reset cannot reseed storage after the reset', async () => {
  const timers = manualScheduler();
  const storage = memoryRepository();
  const core = createCore(storage.repository, { async fetch() { throw new Error('Unexpected lookup'); } }, () => 100, timers.scheduler);
  const plan = core.service.prepare(card('movie', 1, 8, 7), { imdb: true, kp: true, enrich: true });
  await core.service.clear();
  plan.start({ show: () => {}, isCurrent: () => true });
  await settle();
  timers.runDue();
  await settle();
  assert.equal(storage.writes(), 0);
});

test('a failing view on a fresh disk hit is isolated like a network subscriber', async () => {
  const timers = manualScheduler();
  const core = createCore(entryRepository({ read: () => ({ imdb: '8.0', kp: '7.0', expires: 1000 }) }),
    { async fetch() { throw new Error('Unexpected network lookup'); } }, () => 100, timers.scheduler);
  const plan = core.service.prepare(card('tv', 12, null, null), { imdb: true, kp: true, enrich: true });
  let drawn = 0;
  plan.start({ show: () => { if (drawn++) throw new Error('Detached view'); }, isCurrent: () => true });
  const received: DisplayedRatings[] = [];
  plan.start({ show: ratings => received.push(ratings), isCurrent: () => true });
  await settle();
  timers.runDue();
  await settle();
  assert.deepEqual(received[received.length - 1], { imdb: '8.0', kp: '7.0' });
});

test('a view that stops being current before the visibility delay does not look the title up', async () => {
  const timers = manualScheduler();
  let calls = 0;
  const core = createCore(entryRepository(), { async fetch() { calls++; return { imdb: '8.0', kp: null }; } }, () => 0, timers.scheduler);
  let current = true;
  const tracking = core.service.prepare(card('movie', 5, null, null), { imdb: true, kp: true, enrich: true })
    .start({ show: () => {}, isCurrent: () => current });
  assert.equal(tracking.pending, true);
  await settle();
  current = false;
  timers.runDue();
  await settle();
  assert.equal(calls, 0);
  const disposed = core.service.prepare(card('movie', 6, null, null), { imdb: true, kp: true, enrich: true })
    .start({ show: () => {}, isCurrent: () => true });
  disposed.dispose();
  timers.runDue();
  await settle();
  assert.equal(calls, 0);
});

test('a reset during the stored read keeps the card scores instead of drawing an empty badge', async () => {
  const timers = manualScheduler();
  let release!: () => void;
  const reading = new Promise<void>(resolve => { release = resolve; });
  const core = createCore(entryRepository({ read: async () => { await reading; return null; } }),
    { async fetch() { throw new Error('Unexpected lookup'); } }, () => 0, timers.scheduler);
  const shown: DisplayedRatings[] = [];
  core.service.prepare(card('movie', 9, 7, null), { imdb: true, kp: true, enrich: false })
    .start({ show: ratings => shown.push(ratings), isCurrent: () => true });
  const cleared = core.service.clear();
  release();
  await cleared;
  await settle();
  assert.deepEqual(shown, [{ imdb: '7.0', kp: null }]);
});

test('an asynchronously failing view cannot produce an unhandled rejection or block another view', async () => {
  const timers = manualScheduler();
  const core = createCore(entryRepository(), { async fetch() { return { imdb: '8.0', kp: '7.0' }; } }, () => 0, timers.scheduler);
  const plan = core.service.prepare(card('tv', 3, null, null), { imdb: true, kp: true, enrich: true });
  plan.start({ show: async () => { throw new Error('Detached view'); }, isCurrent: () => true });
  const received: DisplayedRatings[] = [];
  plan.start({ show: ratings => received.push(ratings), isCurrent: () => true });
  await settle();
  timers.runDue();
  await settle();
  assert.deepEqual(received[received.length - 1], { imdb: '8.0', kp: '7.0' });
});

test('a foreign catalog card without a TMDB ID neither reads storage nor calls CUB', async () => {
  const timers = manualScheduler();
  const reads: string[] = [];
  let calls = 0;
  const core = createCore(entryRepository({ read: key => { reads.push(key); return null; } }),
    { async fetch() { calls++; return { imdb: '8.0', kp: null }; } }, () => 0, timers.scheduler);
  const preferences = { imdb: true, kp: true, enrich: true };
  const foreign = { type: 'movie', tmdbId: null, catalogId: 99, catalog: 'other', imdb: 7, kp: null } as const;
  const local = await present(core.service, timers, foreign, preferences);
  assert.deepEqual(local.shown, [{ imdb: '7.0', kp: null }]);
  assert.deepEqual([reads, calls], [[], 0]);
  await present(core.service, timers, { ...foreign, tmdbId: 42 }, preferences);
  assert.deepEqual([reads, calls], [['movie:42'], 1]);
});

test('a plan signature changes with each card score and preference and only with them', () => {
  const core = createCore(entryRepository(), { async fetch() { return {}; } }, () => 0);
  const base = card('movie', 1, 8, 7);
  const preferences = { imdb: true, kp: true, enrich: true };
  const signature = (input: CardRatingsInput, prefs: DisplayPreferences) => core.service.prepare(input, prefs).signature;
  const reference = signature(base, preferences);
  assert.equal(signature({ ...base, imdb: '8,0' }, preferences), reference);
  const variants = [
    signature({ ...base, kp: 7.1 }, preferences), signature({ ...base, imdb: null }, preferences),
    signature({ ...base, catalogId: 2 }, preferences), signature({ ...base, type: 'tv' }, preferences),
    signature(base, { ...preferences, enrich: false }), signature(base, { ...preferences, kp: false }),
    signature(base, { ...preferences, imdb: false }),
  ];
  assert.equal(new Set([reference, ...variants]).size, variants.length + 1);
});

test('a visible view waits exactly the visibility delay before looking the title up', async () => {
  const timers = manualScheduler();
  let calls = 0;
  const core = createCore(entryRepository(), { async fetch() { calls++; return { imdb: '8.0', kp: null }; } }, () => 0, timers.scheduler);
  core.service.prepare(card('movie', 8, null, null), { imdb: true, kp: true, enrich: true })
    .start({ show: () => {}, isCurrent: () => true });
  await settle();
  timers.advance(visibilityDelayMs - 1);
  await settle();
  assert.equal(calls, 0);
  timers.advance(1);
  await settle();
  assert.equal(calls, 1);
  assert.equal(visibilityDelayMs, 300);
});

const gate = () => { let open!: () => void; const opened = new Promise<void>(resolve => { open = resolve; }); return { open, opened }; };

test('a view with every source disabled makes no lookup', async () => {
  const timers = manualScheduler();
  let calls = 0;
  const core = createCore(entryRepository(), { async fetch() { calls++; return { imdb: '8', kp: '7' }; } }, () => 0, timers.scheduler);
  await present(core.service, timers, card('movie', 5, null, null), { imdb: false, kp: false, enrich: true });
  assert.equal(calls, 0);
});

test('a view that is no longer current is not drawn into', async () => {
  const timers = manualScheduler();
  const shown: DisplayedRatings[] = [];
  const core = createCore(entryRepository(), { async fetch() { return { imdb: '8', kp: '7' }; } }, () => 0, timers.scheduler);
  let current = true;
  core.service.prepare(card('movie', 5, 7, null), { imdb: true, kp: true, enrich: false })
    .start({ show: ratings => shown.push(ratings), isCurrent: () => current });
  current = false;
  await settle();
  timers.runDue();
  await settle();
  assert.equal(shown.length, 1);
});

test('a disabled source is not drawn after a stored read', async () => {
  const timers = manualScheduler();
  const core = createCore(entryRepository({ read: () => ({ imdb: '7.0', kp: '9.0', expires: 0 }) }),
    { async fetch() { throw new Error('offline'); } }, () => 10, timers.scheduler);
  const { shown } = await present(core.service, timers, card('movie', 1, null, null), { imdb: true, kp: false, enrich: false });
  assert.ok(shown.length >= 1);
  assert.deepEqual(shown.filter(ratings => ratings.kp !== null), []);
});

test('a new card score on a fresh title is observed and persisted', async () => {
  const timers = manualScheduler();
  const storage = memoryRepository({ 'movie:42': { imdb: '8.1', kp: '7.0', expires: 5000, lastCard: { imdb: '8.1', kp: null } } });
  const core = createCore(storage.repository, { async fetch() { throw new Error('offline'); } }, () => 0, timers.scheduler);
  const preferences = { imdb: true, kp: true, enrich: false };
  await present(core.service, timers, card('movie', 42, '8.1', null), preferences);
  await present(core.service, timers, card('movie', 42, '8.2', null), preferences);
  assert.equal(storage.entries.get('movie:42')?.imdb, '8.2');
});

test('a view started before a reset makes no lookup after it', async () => {
  const timers = manualScheduler();
  let calls = 0;
  const core = createCore(entryRepository(), { async fetch() { calls++; return { imdb: '8', kp: '7' }; } }, () => 0, timers.scheduler);
  core.service.prepare(card('movie', 1, null, null), { imdb: true, kp: true, enrich: true }).start({ show: () => {}, isCurrent: () => true });
  await settle();
  await core.service.clear();
  timers.runDue();
  await settle();
  assert.equal(calls, 0);
});

test('a view disposed while its stored read is pending makes no lookup', async () => {
  const timers = manualScheduler();
  let calls = 0;
  const read = gate();
  const core = createCore(entryRepository({ read: async () => { await read.opened; return null; } }),
    { async fetch() { calls++; return { imdb: '8', kp: '7' }; } }, () => 0, timers.scheduler);
  const tracking = core.service.prepare(card('movie', 1, null, null), { imdb: true, kp: true, enrich: true })
    .start({ show: () => {}, isCurrent: () => true });
  await settle(1);
  timers.runDue();
  await settle(1);
  tracking.dispose();
  read.open();
  await settle();
  assert.equal(calls, 0);
});
