import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CardRatingsInput } from '../../../src/application/contracts/poster_ratings';
import { unreadableCapacity } from '../../../src/application/session/unreadable_titles';
import { createCore } from './core';
import { entryRepository } from '../../fixtures/fakes/entry_repository';
import { manualScheduler, settle } from '../../fixtures/fakes/manual_scheduler';
import { key, scores, type FlatEntry } from '../../fixtures/builders/media';

const movie = key('movie', 1);
const local = { imdb: true, kp: true, enrich: false };
const card = (id: number, imdb: number | null = null): CardRatingsInput =>
  ({ type: 'movie', catalogId: id, tmdbId: null, catalog: 'cub', imdb, kp: null });

test('more than a thousand unreadable titles cannot authorize overwriting a pinned poster', async () => {
  let failing = true;
  let stored: FlatEntry = { imdb: '8.2', kp: '7.4', expires: 5000 };
  const writes: FlatEntry[] = [];
  const app = createCore(entryRepository({
    read: () => { if (failing) throw new Error('offline'); return stored; },
    write: (id, value) => { if (id === 'movie:1') { writes.push(value); stored = value; } },
  }), { async fetch() { throw new Error('CUB disabled'); } }, () => 1000);
  const view = { show() {}, isCurrent: () => true };
  const first = app.service.prepare(card(1, 8.5), local).start(view);
  await settle();
  app.service.preload(Array.from({ length: unreadableCapacity }, (_, i) => card(i + 2)), local);
  await settle();
  const next = app.service.prepare(card(1, 8.9), local).start(view);
  await settle();
  assert.equal(writes.length, 0, 'No write before a successful read');
  failing = false;
  await app.observe(movie, scores(8.9));
  await settle();
  assert.deepEqual([stored.imdb, stored.kp], ['8.9', '7.4']);
  first.dispose();
  next.dispose();
});

test('a late lookup cannot overwrite an unreadable record after its diagnostic mark expires', async () => {
  let finish!: () => void;
  const writes: string[] = [];
  const app = createCore(entryRepository({
    read() { throw new Error('offline'); }, write: id => { writes.push(id); },
  }), { async fetch() { await new Promise<void>(resolve => { finish = resolve; }); return { imdb: 8 }; } }, () => 1000);
  const pending = app.refreshed(movie);
  await settle();
  app.service.preload(Array.from({ length: unreadableCapacity }, (_, i) => card(i + 2)), local);
  await settle();
  finish();
  assert.deepEqual(await pending, scores(8));
  await settle();
  assert.deepEqual(writes, []);
});

test('recovery keeps the existing deadline, retry window and lookup score over a repeated card', async () => {
  let failing = true;
  let stored: FlatEntry = {
    imdb: '8.4', kp: '7.5', lastCard: { imdb: '8.0', kp: null }, expires: 5000, retryAfter: 6000,
  };
  const app = createCore(entryRepository({
    read() { if (failing) throw new Error('offline'); return stored; },
    write: (_, value) => { stored = value; },
  }), { async fetch() { return {}; } }, () => 1000);
  await app.observe(movie, scores(8));
  failing = false;
  assert.deepEqual(await app.observe(movie, scores(null, 7.8)), scores(8.4, 7.8));
  await settle();
  assert.deepEqual([stored.expires, stored.retryAfter, stored.imdb, stored.kp], [5000, 6000, '8.4', '7.8']);
});

test('a successful CUB lookup during a storage outage survives recovery with the missing stored score', async () => {
  let failing = true;
  let disk: FlatEntry = { imdb: '7.1', kp: '7.5', expires: 5000, retryAfter: 3000 };
  const app = createCore(entryRepository({
    read() { if (failing) throw new Error('offline'); return disk; },
    write: (_, value) => { disk = value; },
  }), { async fetch() { return { imdb: 8.6 }; } }, () => 1000);
  await app.refreshed(movie);
  failing = false;
  assert.deepEqual(await app.observe(movie, scores()), scores(8.6, 7.5));
  await settle();
  assert.deepEqual([disk.imdb, disk.kp, disk.expires, disk.retryAfter], ['8.6', '7.5', 86401000, undefined]);
});

test('an empty lookup during an outage cannot turn a repeated card into a newer IMDb score', async () => {
  let failing = true;
  const app = createCore(entryRepository({
    read() {
      if (failing) throw new Error('offline');
      return { imdb: '8.4', kp: '7.5', lastCard: { imdb: '8.0', kp: null }, expires: 5000 };
    },
  }), { async fetch() { return {}; } }, () => 1000);
  await app.observe(movie, scores(8));
  await app.refreshed(movie);
  failing = false;
  assert.deepEqual(await app.observe(movie, scores()), scores(8.4, 7.5));
});

test('a later card reaches all attached views, filtered by source, with no delivery after disposal or reset', async () => {
  const app = createCore(entryRepository(), { async fetch() { return {}; } }, () => 1000);
  const kp: (string | null)[] = [];
  const stopped: (string | null)[] = [];
  const plan = app.service.prepare(card(1, 8), { ...local, imdb: false });
  plan.start({ isCurrent: () => true, show: value => { assert.equal(value.imdb, null); kp.push(value.kp); } });
  const old = plan.start({ isCurrent: () => true, show: value => stopped.push(value.kp) });
  await settle();
  old.dispose();
  await app.observe(key('tv', 1), scores(8, 6));
  await app.observe(movie, scores(8, 7.6));
  await settle();
  assert.deepEqual(kp.filter(Boolean), ['7.6']);
  assert.deepEqual(stopped.filter(Boolean), []);
  await app.service.clear();
  await app.observe(movie, scores(8, 7.9));
  await settle();
  assert.deepEqual(kp.filter(Boolean), ['7.6']);
  assert.deepEqual(app.diagnostics, []);
});

test('a card changed elsewhere cannot be rolled back by redrawing the original view', async () => {
  const app = createCore(entryRepository(), { async fetch() { return {}; } }, () => 1000);
  const seen: (string | null)[] = [];
  const view = app.service.prepare(card(1, 7), local).start({ isCurrent: () => true, show: value => seen.push(value.imdb) });
  await settle();
  await app.observe(movie, scores(8));
  view.redraw();
  assert.equal(seen[seen.length - 1], '8.0');
  view.dispose();
});

test('a lookup used to fill a missing source cannot roll back an already refreshed score on recovery', async () => {
  let failing = true;
  const app = createCore(entryRepository({
    read() {
      if (failing) throw new Error('offline');
      return { imdb: '8.4', kp: null, lastCard: { imdb: '8.0', kp: null }, expires: 5000 };
    },
  }), { async fetch() { return { imdb: 8, kp: 7.6 }; } }, () => 1000);
  await app.observe(movie, scores(8));
  await app.refreshed(movie);
  failing = false;
  assert.deepEqual(await app.observe(movie, scores()), scores(8.4, 7.6));
});

for (const imdb of [8.5, null]) test(`an update on the same visible poster retries a failed read with CUB disabled (IMDb ${imdb})`, async () => {
  let failing = true;
  let reads = 0;
  const app = createCore(entryRepository({
    read() {
      reads++;
      if (failing) throw new Error('offline');
      return { imdb: '7.0', kp: '7.9', expires: 5000 };
    },
  }), { async fetch() { throw new Error('CUB disabled'); } }, () => 1000);
  const seen: (string | null)[] = [];
  const input = card(1, imdb);
  const view = { isCurrent: () => true, show: (value: { kp: string | null }) => seen.push(value.kp) };
  const existing = app.service.prepare(input, local).start(view);
  await settle();
  failing = false;
  const plan = app.service.prepare(input, local);
  if (plan.keeps(existing)) existing.redraw();
  else {
    existing.dispose();
    plan.start(view);
  }
  await settle();
  assert.deepEqual([reads, seen[seen.length - 1]], [2, '7.9']);
});

test('a recovered disk read during an in-flight lookup cannot lose the recovered score', async () => {
  let failing = true;
  let reply!: () => void;
  let stored: FlatEntry = { imdb: null, kp: '7.9', expires: 5000 };
  const app = createCore(entryRepository({
    read() { if (failing) throw new Error('offline'); return stored; },
    write: (_, value) => { stored = value; },
  }), { async fetch() { await new Promise<void>(resolve => { reply = resolve; }); return { imdb: 8.5 }; } }, () => 1000);
  await app.observe(movie, scores(8.2));
  const pending = app.refreshed(movie);
  await settle();
  failing = false;
  await app.observe(movie, scores());
  reply();
  assert.deepEqual(await pending, scores(8.2, 7.9));
  await settle();
  assert.deepEqual([stored.imdb, stored.kp], ['8.2', '7.9']);
});

test('a later successful read also updates a still visible empty poster without new card scores', async () => {
  let failing = true;
  let writes = 0;
  const app = createCore(entryRepository({
    read() {
      if (failing) throw new Error('offline');
      return { imdb: '7.0', kp: '7.9', expires: 5000 };
    },
    write() { writes++; },
  }), { async fetch() { throw new Error('CUB disabled'); } }, () => 1000);
  const seen: (string | null)[] = [];
  const first = app.service.prepare(card(1), local).start({ isCurrent: () => true, show: value => seen.push(value.kp) });
  await settle();
  failing = false;
  app.service.preload([card(1)], local);
  await settle();
  assert.deepEqual([seen[seen.length - 1], writes], ['7.9', 0]);
  first.dispose();
});

test('retrying local storage must not fetch a hidden score when the card covers the selection', async () => {
  let calls = 0;
  let reads = 0;
  const app = createCore(entryRepository({
    read() { reads++; throw new Error('offline'); },
  }), { async fetch() { calls++; return { kp: 7 }; } }, () => 1000);
  const preferences = { imdb: true, kp: false, enrich: true };
  for (let i = 0; i < 2; i++) {
    app.service.preload([card(1, 8.5)], preferences);
    await settle();
  }
  assert.deepEqual([reads, calls], [2, 0]);
});

test('recovery with a changed card shows and saves only the final merged score', async () => {
  let failing = true;
  const writes: FlatEntry[] = [];
  const app = createCore(entryRepository({
    read() {
      if (failing) throw new Error('offline');
      return { imdb: '7.0', kp: '7.9', expires: 5000 };
    },
    write(_, value) { writes.push(value); },
  }), { async fetch() { throw new Error('CUB disabled'); } }, () => 1000);
  await app.observe(movie, scores(8.5));
  failing = false;
  const shown: (string | null)[] = [];
  const view = app.service.prepare(card(1, 8.9), local).start({
    isCurrent: () => true, show: value => shown.push(value.imdb),
  });
  await settle();
  assert.deepEqual({ shown, saved: writes.map(row => [row.imdb, row.kp]) },
    { shown: ['8.9', '8.9'], saved: [['8.9', '7.9']] });
  view.dispose();
});

test('restoring old card history before or after a lookup yields the same fresh scores', async () => {
  for (const recoverFirst of [true, false]) {
    let offline = true;
    let stored: FlatEntry = { imdb: '7.0', kp: '6.5', lastCard: { imdb: '7.0', kp: '6.5' }, expires: 10 };
    let reply!: () => void;
    const app = createCore(entryRepository({
      read() { if (offline) throw new Error('offline'); return stored; },
      write(_, value) { stored = value; },
    }), { async fetch() {
      await new Promise<void>(resolve => { reply = resolve; });
      return { imdb: 8.7, kp: 7.9 };
    } }, () => 1000);
    const pending = app.refreshed(movie);
    await settle();
    offline = false;
    if (recoverFirst) await app.observe(movie, scores());
    reply();
    await pending;
    await app.observe(movie, scores());
    await settle();
    assert.deepEqual([stored.imdb, stored.kp, stored.expires], ['8.7', '7.9', 604801000]);
  }
});

test('recovery distinguishes a score that changed back from a repeated score on another source', async () => {
  let offline = true;
  let stored: FlatEntry = { imdb: '8.4', kp: '7.1', lastCard: { imdb: '8.0', kp: '7.0' }, expires: 5000 };
  const app = createCore(entryRepository({
    read() { if (offline) throw new Error('offline'); return stored; },
    write(_, value) { stored = value; },
  }), { async fetch() { return {}; } }, () => 1000);
  await app.observe(movie, scores(8.1, 7));
  await app.observe(movie, scores(8, 7));
  offline = false;
  assert.deepEqual(await app.observe(movie, scores(8, 7)), scores(8, 7.1));
  await settle();
  assert.deepEqual([stored.imdb, stored.kp, stored.expires], ['8.0', '7.1', 5000]);
});

test('a retained view cannot replay old scores during a delayed reset or after disposal', async () => {
  let release!: () => void;
  const app = createCore(entryRepository({
    clear: () => new Promise<void>(resolve => { release = resolve; }),
  }), { async fetch() { return {}; } }, () => 1000);
  const seen: (string | null)[] = [];
  const plan = app.service.prepare(card(1), local);
  const view = { show: (value: { imdb: string | null }) => seen.push(value.imdb), isCurrent: () => true };
  const old = plan.start(view);
  const detached = plan.start(view);
  await settle();
  await app.observe(movie, scores(9));
  await settle();
  assert.equal(seen[seen.length - 1], '9.0');
  detached.dispose();
  const before = seen.length;
  detached.redraw();
  const clearing = app.service.clear();
  await settle();
  old.redraw();
  release();
  await clearing;
  old.redraw();
  assert.equal(seen.length, before);
});

test('a repeated card arriving during a lookup cannot suppress CUB in any recovery order', async () => {
  for (const recover of ['afterReply', 'duringLookup', 'beforeCard']) {
    let offline = true;
    let stored: FlatEntry = { imdb: '7.5', kp: '6.5', lastCard: { imdb: '7.0', kp: '6.5' }, expires: 10 };
    let reply!: () => void;
    const app = createCore(entryRepository({
      read() { if (offline) throw new Error('offline'); return stored; },
      write(_, value) { stored = value; },
    }), { async fetch() {
      await new Promise<void>(resolve => { reply = resolve; });
      return { imdb: 8.7, kp: 8.1 };
    } }, () => 1000);
    await app.observe(movie, scores());
    const pending = app.refreshed(movie);
    await settle();
    offline = recover !== 'beforeCard';
    await app.observe(movie, scores(7, 7.3));
    offline = false;
    if (recover === 'duringLookup') await app.observe(movie, scores());
    reply();
    await pending;
    await app.observe(movie, scores(7, 7.3));
    await settle();
    assert.deepEqual([stored.imdb, stored.kp], ['8.7', '7.3'], recover);
  }
});

test('a repeated card after a successful offline lookup restores the provider score on recovery', async () => {
  let offline = true;
  let stored: FlatEntry = { imdb: '7.5', kp: '7.1', lastCard: { imdb: '7.0', kp: null }, expires: 1 };
  const app = createCore(entryRepository({
    read() { if (offline) throw new Error('offline'); return stored; },
    write(_, value) { stored = value; },
  }), { async fetch() { return { imdb: 8.7, kp: 8.1 }; } }, () => 1000);
  await app.refreshed(movie);
  await app.observe(movie, scores(7, 7.2));
  offline = false;
  await app.observe(movie, scores(7, 7.2));
  await settle();
  assert.deepEqual([stored.imdb, stored.kp], ['8.7', '7.2']);
});

test('a pending CUB lookup does not block a host update from retrying IndexedDB', async () => {
  let failing = true;
  let calls = 0;
  let reply!: () => void;
  const timers = manualScheduler();
  const app = createCore(entryRepository({
    read() { if (failing) throw new Error('offline'); return { imdb: null, kp: '7.1', expires: 1 }; },
  }), { async fetch() {
    calls++;
    await new Promise<void>(resolve => { reply = resolve; });
    return { imdb: 8.7 };
  } }, () => 1000, timers.scheduler);
  const seen: (string | null)[] = [];
  const view = { show: (value: { kp: string | null }) => seen.push(value.kp), isCurrent: () => true };
  const prepare = () => app.service.prepare(card(1), { ...local, enrich: true });
  const first = prepare().start(view);
  timers.advance(300);
  await settle();
  failing = false;
  const plan = prepare();
  if (plan.keeps(first)) first.redraw();
  else { first.dispose(); plan.start(view); }
  await settle();
  const before = seen[seen.length - 1];
  reply();
  await settle();
  timers.advance(500);
  await settle();
  assert.deepEqual([calls, before, app.peek(movie)], [1, '7.1', scores(8.7, 7.1)]);
});

test('repeated host updates during a storage outage do not restart the visibility delay', async () => {
  const timers = manualScheduler();
  let requests = 0;
  const app = createCore(entryRepository({ read() { throw new Error('offline'); } }),
    { async fetch() { requests++; return { imdb: 8 }; } }, () => 1000, timers.scheduler);
  const view = { show() {}, isCurrent: () => true };
  const prepare = () => app.service.prepare(card(1), { ...local, enrich: true });
  let active = prepare().start(view);
  for (let i = 0; i < 4; i++) {
    await settle();
    timers.advance(100);
    const plan = prepare();
    if (plan.keeps(active)) active.redraw();
    else { active.dispose(); active = plan.start(view); }
  }
  await settle();
  assert.equal(requests, 1);
  active.dispose();
});

for (const timing of ['before', 'after', 'disabled']) test(`retry on redraw preserves a newer card, CUB ${timing}`, async () => {
  const enrich = timing !== 'disabled';
  const timers = manualScheduler();
  let offline = true;
  let stored: FlatEntry | null = null;
  let finish: (() => void) | undefined;
  const app = createCore(entryRepository({
    read() { if (offline) throw new Error('offline'); return stored; },
    write(_, value) { stored = value; },
  }), { async fetch() {
    await new Promise<void>(resolve => { finish = resolve; });
    return { kp: 7.8 };
  } }, () => 1000, timers.scheduler);
  const seen: (string | null)[] = [];
  const view = { show: (value: { imdb: string | null }) => seen.push(value.imdb), isCurrent: () => true };
  const prepare = () => app.service.prepare(card(1, 7), { ...local, enrich });
  const first = prepare().start(view);
  timers.advance(300);
  await settle();
  await app.observe(movie, scores(8));
  assert.equal(seen[seen.length - 1], '8.0');
  if (timing === 'before') {
    finish?.();
    await settle();
  }
  offline = false;
  const plan = prepare();
  if (plan.keeps(first)) first.redraw();
  else { first.dispose(); plan.start(view); }
  await settle();
  finish?.();
  await settle();
  assert.deepEqual([seen[seen.length - 1], (stored as FlatEntry | null)?.imdb], ['8.0', '8.0']);
});
