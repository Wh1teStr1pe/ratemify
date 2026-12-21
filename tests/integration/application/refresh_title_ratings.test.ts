import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RatingsSourceError } from '../../../src/application/ports/external/ratings_source';
import { RatingsStorageError } from '../../../src/application/ports/repositories/title_repository';
import type { TitleRatings } from '../../../src/application/dto/title_ratings';
import { memoryCapacity } from '../../../src/application/session/title_memory';
import { RatedTitle } from '../../../src/domain/entities/rated_title';
import { defaultRatingsPolicy } from '../../../src/domain/value_objects/ratings_policy';
import type { MediaKey } from '../../../src/domain/value_objects/media_key';
import { ratingSources } from '../../../src/domain/value_objects/rating_source';
import type { Ratings } from '../../../src/domain/value_objects/ratings';
import { scores, type FlatEntry, key } from '../../fixtures/builders/media';
import { createCore } from './core';
import { entryRepository } from '../../fixtures/fakes/entry_repository';
import { settle } from '../../fixtures/fakes/manual_scheduler';

const media: MediaKey = key('movie', '1');
const oneDay = 86_400_000;
const both = { imdb: true, kp: true };
const blank = scores();

test('partial scores retry after a day; a failed refresh preserves the score and backs off', async () => {
  let time = 0;
  let calls = 0;
  let stored: FlatEntry | null = null;
  const core = createCore(entryRepository({
    read: () => stored,
    write: (_key, entry) => { stored = entry; },
  }), {
    async fetch() {
      if (++calls === 1) return { imdb: '8.0', kp: null };
      throw new Error('offline');
    },
  }, () => time);
  await core.refreshed(media);
  time = oneDay - 1;
  await core.refreshed(media);
  assert.equal(calls, 1);
  time = oneDay;
  assert.equal((await core.refreshed(media)).imdb, '8.0');
  assert.equal(calls, 2);
  time += 299_999;
  await core.refreshed(media);
  assert.equal(calls, 2);
  time++;
  await core.refreshed(media);
  assert.equal(calls, 3);
});

test('a response arriving after cache reset cannot restore old scores', async () => {
  let complete!: (ratings: { imdb: string; kp: null }) => void;
  let started!: () => void;
  const sending = new Promise<void>(resolve => { started = resolve; });
  let writes = 0;
  let updates = 0;
  const core = createCore(entryRepository({ write: () => { writes++; } }), {
    fetch() { return new Promise(resolve => { complete = resolve; started(); }); },
  }, () => 0);
  core.refresh(media, () => updates++);
  await sending;
  await core.clear();
  complete({ imdb: '8.0', kp: null });
  await settle();
  assert.equal(core.peek(media).imdb, null);
  assert.equal(updates, 0);
  assert.equal(writes, 0);
});

test('a failed persistent reset is reported and a later reset can succeed', async () => {
  const failure = new Error('Transaction aborted');
  let stored: FlatEntry | null = { imdb: '8.6', kp: null, expires: oneDay };
  let attempts = 0;
  const core = createCore(entryRepository({
    read: () => stored,
    write: (_key, entry) => { stored = entry; },
    clear: () => {
      if (++attempts === 1) throw failure;
      stored = null;
    },
  }), { async fetch() { throw new Error('Unexpected request'); } }, () => 0);
  await core.observe(media, blank);
  await assert.rejects(core.clear(), (error: unknown) => error instanceof RatingsStorageError && error.reason === failure);
  assert.equal((await core.observe(media, blank)).imdb, '8.6');
  await core.clear();
  assert.equal((await core.observe(media, blank)).imdb, null);
});

test('a failing subscriber does not block other subscribers or subsequent refreshes', async () => {
  let calls = 0;
  const core = createCore(entryRepository(), { async fetch() { calls++; return { imdb: '8.2', kp: null }; } }, () => 0);
  const delivered: TitleRatings[] = [];
  core.refresh(media, () => { throw new Error('Detached renderer'); });
  core.refresh(media, async () => { throw new Error('Asynchronous renderer failed'); });
  core.refresh(media, result => delivered.push(result));
  await settle();
  assert.deepEqual(delivered.map(value => value.imdb), ['8.2']);
  assert.equal((await core.refreshed(media)).imdb, '8.2');
  assert.equal(calls, 1);
});

test('a failed lookup keeps its freshness deadline and retry window across card changes and restart', async () => {
  let time = oneDay;
  let stored: FlatEntry = { imdb: '8.1', kp: '7.9', expires: time };
  let calls = 0;
  const start = () => createCore(entryRepository({
    read: () => stored,
    write: (_key, entry) => { stored = entry; },
  }), { async fetch() {
    if (++calls === 1) throw new Error('offline');
    return { imdb: '8.4', kp: '7.9' };
  } }, () => time);
  let core = start();
  await core.refreshed(media);
  await settle();
  assert.equal(stored.expires, oneDay);
  assert.equal(stored.retryAfter, oneDay + 300_000);
  assert.equal(core.fresh(media, blank, both), false);
  await core.observe(media, scores('8.2'));
  time += 299_999;
  core = start();
  assert.equal((await core.refreshed(media)).imdb, '8.2');
  assert.equal(calls, 1);
  time++;
  assert.equal((await core.refreshed(media)).imdb, '8.4');
  await settle();
  assert.equal(stored.retryAfter, undefined);
  assert.equal(stored.expires, time + 7 * oneDay);
});

test('the first host scores after a cold failure get their own freshness deadline', async () => {
  let time = 1000;
  let calls = 0;
  const core = createCore(entryRepository(), { async fetch() { calls++; throw new Error('offline'); } }, () => time);
  await core.refreshed(media);
  await core.observe(media, scores('8.1'));
  assert.equal(core.fresh(media, blank, { imdb: true, kp: false }), true);
  assert.equal(core.fresh(media, blank, both), false);
  await core.refreshed(media);
  assert.equal(calls, 1);
  await core.observe(media, scores(null, '7.9'));
  time += 300_000;
  assert.equal(core.fresh(media, blank, both), true);
  await core.refreshed(media);
  assert.equal(calls, 1);
  time = 1000 + 7 * oneDay;
  assert.equal(core.fresh(media, blank, both), false);
});

test('a delayed persistent read cannot overwrite a title saved during that read', async () => {
  let finishRead!: (value: FlatEntry) => void;
  let confirmRead!: () => void;
  const reading = new Promise<void>(resolve => { confirmRead = resolve; });
  const core = createCore(entryRepository({
    read: () => new Promise<FlatEntry>(resolve => { finishRead = resolve; confirmRead(); }),
  }), { async fetch() { throw new Error('Unexpected request'); } }, () => oneDay);
  const local = core.observe(media, blank);
  await reading;
  const refreshed = RatedTitle.unseen(media);
  refreshed.completeLookup(scores(8.4, 7.9), refreshed.beginLookup(), oneDay, defaultRatingsPolicy);
  core.titles.save(refreshed);
  finishRead({ imdb: '5.0', kp: null, expires: 0 });
  assert.equal((await local).imdb, '8.4');
  assert.equal(core.peek(media).imdb, '8.4');
});

test('slow background persistence for one film does not hold up another film', async () => {
  let finishWrite!: () => void;
  let reads = 0;
  const core = createCore(entryRepository({
    read: () => { reads++; return null; },
    write: () => new Promise<void>(resolve => { finishWrite = resolve; }),
  }), { async fetch() { return { imdb: '8.1', kp: '7.8' }; } }, () => 100);
  await core.refreshed(media);
  const other = core.observe(key('tv', media.id), blank);
  await settle(1);
  try { assert.equal(reads, 2); }
  finally { finishWrite(); await other; }
});

test('unsubscribing one registration leaves another registration of the same callback active', async () => {
  let delivered = 0;
  const core = createCore(entryRepository(), { async fetch() { return { imdb: '8.1', kp: '7.8' }; } }, () => 100);
  const update = () => { delivered++; };
  const leave = core.refresh(media, update);
  core.refresh(media, update);
  leave();
  await settle();
  assert.equal(delivered, 1);
});

test('an expired CUB value is kept when a refresh omits it', async () => {
  let time = 0;
  let result: { imdb: string | null; kp: string | null } = { imdb: '8.5', kp: '7.5' };
  const core = createCore(entryRepository(), { async fetch() { return result; } }, () => time);
  await core.observe(media, scores('8.0', '7.0'));
  time += 7 * oneDay;
  assert.equal((await core.refreshed(media)).imdb, '8.5');
  time += 7 * oneDay;
  result = { imdb: null, kp: '7.7' };
  const refreshed = await core.refreshed(media);
  assert.equal(refreshed.imdb, '8.5');
  assert.equal(refreshed.kp, '7.7');
});

test('a refresh requested by a subscriber reevaluates freshness after the completed job', async () => {
  let time = 0;
  let calls = 0;
  const core = createCore(entryRepository(), {
    async fetch() { calls++; return { imdb: calls === 1 ? '8.1' : '8.2', kp: null }; },
  }, () => time);
  const next = await new Promise<TitleRatings>(resolve => core.refresh(media, () => {
    time += oneDay;
    core.refresh(media, resolve);
  }));
  assert.equal(next.imdb, '8.2');
  assert.equal(calls, 2);
});

test('a view can cancel a queued title during delivery before that title calls CUB', async () => {
  const started: string[] = [];
  const replies = new Map<string, (value: { imdb: string; kp: null }) => void>();
  const core = createCore(entryRepository(), {
    fetch({ id }) {
      started.push(id);
      return new Promise(resolve => replies.set(id, resolve));
    },
  }, () => oneDay);
  const second: MediaKey = key(media.type, '2');
  const third: MediaKey = key(media.type, '3');
  let cancelQueued!: () => void;
  core.refresh(media, () => cancelQueued());
  core.refresh(second, () => {});
  cancelQueued = core.refresh(third, () => {});
  await settle();
  assert.deepEqual(started, ['1', '2']);
  replies.get('1')!({ imdb: '8.1', kp: null });
  await settle();
  for (const reply of replies.values()) reply({ imdb: '8.2', kp: null });
  assert.deepEqual(started, ['1', '2']);
});

test('a refresh without scores keeps the scores that are already known', async () => {
  let stored: FlatEntry | null = { imdb: '8.1', kp: '7.9', expires: 0 };
  const core = createCore(entryRepository({
    read: () => stored,
    write: (_key, entry) => { stored = entry; },
  }), { async fetch() { return { imdb: null, kp: null }; } }, () => 1000);
  const shown = await core.refreshed(media);
  assert.deepEqual([shown.imdb, shown.kp], ['8.1', '7.9']);
  await settle();
  assert.deepEqual([stored?.imdb, stored?.kp], ['8.1', '7.9']);
});

test('a refresh with one score keeps the other known score', async () => {
  const core = createCore(entryRepository({ read: () => ({ imdb: '8.1', kp: '7.9', expires: 0 }) }),
    { async fetch() { return { imdb: '8.3', kp: null }; } }, () => 1000);
  const shown = await core.refreshed(media);
  assert.deepEqual([shown.imdb, shown.kp], ['8.3', '7.9']);
});

test('a failed refresh after an unreadable store does not overwrite the stored record', async () => {
  const writes: FlatEntry[] = [];
  const core = createCore(entryRepository({
    read() { throw new Error('storage stalled'); },
    write: (_key, entry) => { writes.push(entry); },
  }), { async fetch() { throw new Error('offline'); } }, () => 1000);
  await core.refreshed(media);
  await settle();
  assert.deepEqual(writes, []);
  assert.deepEqual(core.diagnostics.map(event => event.code), ['ratings_storage.read_unavailable', 'ratings_source.transport']);
});

test('a defect in merging lookup scores is reported, backs off and still settles the views', async () => {
  let stored: FlatEntry | null = { imdb: '8.1', kp: null, expires: 0 };
  const broken = { get imdb(): never { throw new Error('defect'); }, kp: null } as unknown as Ratings;
  const core = createCore(entryRepository({ read: () => stored, write: (_key, entry) => { stored = entry; } }),
    { provides: ratingSources, fetch: async () => broken }, () => 1000);
  const delivered = await core.refreshed(media);
  await settle();
  assert.deepEqual(core.diagnostics.map(event => event.code), ['ratings_lookup.failed']);
  assert.equal(delivered.imdb, '8.1');
  assert.equal(stored?.retryAfter, 1000 + 300_000);
});

test('typed lookup and storage failures reach diagnostics once with their codes', async () => {
  const core = createCore(entryRepository({ write: () => { throw new RatingsStorageError('aborted'); } }),
    { fetch: async () => { throw new RatingsSourceError('timeout'); } }, () => 1000);
  await core.refreshed(media);
  await settle();
  assert.deepEqual(core.diagnostics.map(event => event.code), ['ratings_source.timeout', 'ratings_storage.aborted']);
});

test('an unreadable stored title is reported once per title and is persisted again once storage reads it', async () => {
  let failing = true;
  const writes: string[] = [];
  const core = createCore(entryRepository({
    read: () => { if (failing) throw new Error('stalled'); return null; },
    write: key => { writes.push(key); },
  }), { async fetch() { return { imdb: '8.0', kp: '7.0' }; } }, () => 1000);
  assert.equal(await core.store.load(media), null);
  assert.equal(await core.store.load(media), null);
  await core.observe(media, scores(7));
  assert.deepEqual(core.diagnostics.map(event => event.code), ['ratings_storage.read_unavailable']);
  assert.equal(writes.length, 0);
  failing = false;
  for (let id = 2; id <= memoryCapacity + 1; id++) core.store.save(RatedTitle.unseen(key('tv', id)));
  assert.equal(core.store.peek(media), undefined);
  await core.observe(media, scores(8));
  await settle();
  assert.ok(writes.includes('movie:1'));
});

test('a lookup that completes after memory evicted an unreadable title still does not overwrite its record', async () => {
  const writes: string[] = [];
  let reply!: (value: { imdb: string; kp: string }) => void;
  const core = createCore(entryRepository({
    read: key => { if (key === 'movie:1') throw new Error('stalled'); return null; },
    write: key => { writes.push(key); },
  }), { fetch: () => new Promise(resolve => { reply = resolve; }) }, () => 1000);
  await core.observe(media, scores(7));
  const done = core.refreshed(media);
  await settle();
  for (let id = 2; id <= memoryCapacity + 1; id++) core.store.save(RatedTitle.unseen(key('tv', id)));
  reply({ imdb: '8.0', kp: '7.0' });
  await done;
  await settle();
  assert.equal(writes.includes('movie:1'), false);
});


test('a title held by a visible view survives memory pressure', async () => {
  const core = createCore(entryRepository(), { async fetch() { return {}; } }, () => 1000);
  await core.observe(media, scores(7));
  const release = core.titles.hold(media);
  for (let id = 2; id <= memoryCapacity + 5; id++) core.titles.save(RatedTitle.unseen(key('tv', id)));
  assert.equal(core.peek(media).imdb, '7.0');
  release();
  core.titles.save(RatedTitle.unseen(key('tv', '999999')));
  assert.equal(core.titles.peek(media), undefined);
});

const gate = () => { let open!: () => void; const opened = new Promise<void>(resolve => { open = resolve; }); return { open, opened }; };

test('a view that leaves while the stored record is being read causes no CUB request', async () => {
  const read = gate();
  let calls = 0;
  const core = createCore(entryRepository({ read: async () => { await read.opened; return null; } }),
    { async fetch() { calls++; return { imdb: '8.0', kp: '7.0' }; } }, () => 1000);
  const cancel = core.refresh(media, () => {});
  await settle(1);
  cancel();
  read.open();
  await settle();
  assert.equal(calls, 0);
});

test('simultaneous loads of one title read storage once', async () => {
  let reads = 0;
  const read = gate();
  const core = createCore(entryRepository({ read: async () => { reads++; await read.opened; return null; } }), { async fetch() { return {}; } }, () => 0);
  const first = core.store.load(media);
  const second = core.store.load(media);
  read.open();
  await Promise.all([first, second]);
  assert.equal(reads, 1);
});

test('a read after a reset waits for the reset and a pending write cannot outlive it', async () => {
  const write = gate();
  const clearing = gate();
  const entries = new Map<string, FlatEntry>([['movie:1', { imdb: '8.6', kp: null, expires: 1 }]]);
  const core = createCore(entryRepository({
    read: key => entries.get(key) ?? null,
    write: async (key, entry) => { await write.opened; entries.set(key, entry); },
    clear: async () => { await clearing.opened; entries.clear(); },
  }), { async fetch() { return {}; } }, () => 0);
  core.store.save(RatedTitle.unseen(key('movie', '2')));
  const cleared = core.clear();
  const loaded = core.store.load(media);
  await settle(1);
  write.open();
  clearing.open();
  await cleared;
  assert.equal((await loaded)?.ratings.imdb ?? null, null);
  assert.deepEqual([...entries.keys()], []);
});

test('an observation in flight during a reset seeds nothing afterwards', async () => {
  const read = gate();
  let writes = 0;
  const core = createCore(entryRepository({ read: async () => { await read.opened; return null; }, write: () => { writes++; } }),
    { async fetch() { return {}; } }, () => 0);
  const observed = core.observe(media, scores(8));
  await settle(1);
  const cleared = core.clear();
  read.open();
  await cleared;
  await observed;
  await settle();
  assert.equal(writes, 0);
  assert.equal(core.titles.peek(media), undefined);
});

test('a stored read in flight during a reset does not put the old record into memory', async () => {
  const read = gate();
  const core = createCore(entryRepository({ read: async () => { await read.opened; return { imdb: '8.6', kp: null, expires: 1 }; } }),
    { async fetch() { return {}; } }, () => 0);
  const loading = core.store.load(media);
  await settle(1);
  await core.clear();
  read.open();
  await loading;
  await settle();
  assert.equal(core.titles.peek(media), undefined);
});

test('a provider that supplies only IMDb makes an IMDb-only lookup complete for a week', async () => {
  const stored: { entry: FlatEntry | null } = { entry: null };
  const core = createCore(entryRepository({ read: () => stored.entry, write: (_key, entry) => { stored.entry = entry; } }),
    { provides: ['imdb'], fetch: async () => scores('8.0') }, () => 0);
  await core.refreshed(media);
  await settle();
  assert.equal(stored.entry?.expires, 7 * oneDay);
});
