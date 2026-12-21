import { engine } from '../../../src/infrastructure/system/query_engine';
import { signalChannel } from '../../../src/infrastructure/system/signal_channel';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DiagnosticEvent } from '../../../src/application/ports/system/diagnostics';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { createPersistenceOrder } from '../../../src/application/session/persistence_order';
import { createTitleMemory } from '../../../src/application/session/title_memory';
import { createTitleStore } from '../../../src/application/session/title_store';
import { createUnreadableTitles } from '../../../src/application/session/unreadable_titles';
import { RatedTitle } from '../../../src/domain/entities/rated_title';
import { key, type FlatEntry } from '../../fixtures/builders/media';
import { entryRepository, type EntryHooks } from '../../fixtures/fakes/entry_repository';
import { settle } from '../../fixtures/fakes/manual_scheduler';

const media = key('movie', 1);

function store(hooks: EntryHooks) {
  const events: DiagnosticEvent[] = [];
  const titles = createTitleStore({
    openChannel: signalChannel,
    repository: entryRepository(hooks), epoch: createCacheEpoch(), reads: engine.requests(), memory: createTitleMemory(engine.records()),
    unreadable: createUnreadableTitles(), order: createPersistenceOrder(), diagnostics: { report: event => { events.push(event); } },
  });
  return { titles, events };
}

test('an absent title is remembered as unseen, so the next load reads nothing', async () => {
  let reads = 0;
  const { titles } = store({ read: () => { reads++; return null; } });
  assert.deepEqual((await titles.load(media))?.ratings, { imdb: null, kp: null });
  await titles.load(media);
  assert.equal(reads, 1);
});

test('an unreadable title is reported once and its writes are held back until a read succeeds', async () => {
  let failing = true;
  const writes: string[] = [];
  const { titles, events } = store({
    read: () => { if (failing) throw new Error('stalled'); return null; },
    write: id => { writes.push(id); },
  });
  assert.equal(await titles.load(media), null);
  assert.equal(await titles.load(media), null);
  titles.save(RatedTitle.unseen(media));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([events.map(event => event.code), writes], [['ratings_storage.read_unavailable'], []]);
  failing = false;
  await titles.clear();
  await titles.load(media);
  titles.save(RatedTitle.unseen(media));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, ['movie:1']);
});

test('a title saved while its read is pending wins over the record that is read', async () => {
  let finish!: (entry: FlatEntry) => void;
  const { titles } = store({ read: () => new Promise<FlatEntry>(resolve => { finish = resolve; }) });
  const loading = titles.load(media);
  await new Promise(resolve => setImmediate(resolve));
  const saved = RatedTitle.unseen(media);
  titles.save(saved);
  finish({ imdb: '5.0', kp: null, expires: 0 });
  assert.equal(await loading, saved);
  assert.equal(titles.current(media), saved);
});

function storeWith(hooks: EntryHooks) {
  return createTitleStore({
    openChannel: signalChannel,
    repository: entryRepository(hooks), epoch: createCacheEpoch(), reads: engine.requests(), memory: createTitleMemory(engine.records()),
    unreadable: createUnreadableTitles(), order: createPersistenceOrder(), diagnostics: { report: () => {} },
  });
}

test('an unreadable title is read again by the next load', async () => {
  let failing = true;
  const titles = storeWith({ read: () => { if (failing) throw new Error('stalled'); return { imdb: '7.0', kp: null, expires: 5 }; } });
  assert.equal(await titles.load(media), null);
  failing = false;
  assert.equal((await titles.load(media))?.ratings.imdb, '7.0');
});

test('a load after a reset does not join a read that started before it', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const titles = storeWith({ read: async () => { await gate; return { imdb: '7.0', kp: null, expires: 5 }; } });
  const before = titles.load(media);
  await settle(1);
  await titles.clear();
  const after = titles.load(media);
  release();
  assert.equal(await before, null);
  assert.equal((await after)?.ratings.imdb, '7.0');
});

test('a reset forgets unreadable marks, so the next save is written', async () => {
  let failing = true;
  const writes: string[] = [];
  const titles = storeWith({ read: () => { if (failing) throw new Error('stalled'); return null; }, write: id => { writes.push(id); } });
  await titles.load(media);
  failing = false;
  await titles.clear();
  titles.save(RatedTitle.unseen(media));
  await settle(2);
  assert.deepEqual(writes, ['movie:1']);
});

test('a save after a reset is written only once the reset has finished', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const steps: string[] = [];
  const titles = storeWith({ clear: async () => { await gate; steps.push('cleared'); }, write: () => { steps.push('write'); } });
  const clearing = titles.clear();
  titles.save(RatedTitle.unseen(media));
  await settle(2);
  release();
  await clearing;
  await settle(2);
  assert.deepEqual(steps, ['cleared', 'write']);
});

test('a repository that rejects its read is unavailable, not absent', async () => {
  const titles = createTitleStore({
    openChannel: signalChannel,
    repository: { find: () => Promise.reject(new Error('port broken')), save: async () => {}, clear: async () => {} },
    epoch: createCacheEpoch(), reads: engine.requests(), memory: createTitleMemory(engine.records()), unreadable: createUnreadableTitles(), order: createPersistenceOrder(), diagnostics: { report: () => {} },
  });
  assert.equal(await titles.load(media), null);
});

test('a write that fails without a code of its own is reported as a failed storage write', async () => {
  const events: DiagnosticEvent[] = [];
  const titles = createTitleStore({
    openChannel: signalChannel,
    repository: { find: async () => ({ status: 'absent' }), save: () => Promise.reject(new Error('port broken')), clear: async () => {} },
    epoch: createCacheEpoch(), reads: engine.requests(), memory: createTitleMemory(engine.records()), unreadable: createUnreadableTitles(), order: createPersistenceOrder(),
    diagnostics: { report: event => { events.push(event); } },
  });
  titles.save(RatedTitle.unseen(media));
  await settle(2);
  assert.deepEqual(events, [{ code: 'ratings_storage.failed' }]);
});

test('a read that finishes after the cache epoch moved yields nothing and keeps nothing', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const epoch = createCacheEpoch();
  const titles = createTitleStore({
    openChannel: signalChannel,
    repository: entryRepository({ read: async () => { await gate; return { imdb: '7.0', kp: null, expires: 5 }; } }), epoch,
    reads: engine.requests(), memory: createTitleMemory(engine.records()), unreadable: createUnreadableTitles(), order: createPersistenceOrder(), diagnostics: { report: () => {} },
  });
  const loading = titles.load(media);
  epoch.advance();
  release();
  assert.deepEqual([await loading, titles.current(media)], [null, undefined]);
});

test('a failed query provider reports an unreadable title without authorizing blind writes', async () => {
  let saved = 0;
  const errors: string[] = [];
  const titles = createTitleStore({
    openChannel: signalChannel, repository: entryRepository({ write() { saved++; } }), epoch: createCacheEpoch(),
    reads: { ...engine.requests(), async run() { throw Error('provider failed'); } }, memory: createTitleMemory(engine.records()),
    unreadable: createUnreadableTitles(), order: createPersistenceOrder(), diagnostics: { report(e) { errors.push(e.code); } },
  });
  const provisional = await titles.acquire(media);
  titles.save(provisional);
  await settle();
  assert.equal(saved, 0);
  assert.deepEqual(errors, ['ratings_storage.read_unavailable']);
});
