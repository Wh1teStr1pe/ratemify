import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDBFactory, forceCloseDatabase } from 'fake-indexeddb';
import type { RatedTitleRepository } from '../../../../src/application/ports/repositories/title_repository';
import type { MediaKey } from '../../../../src/domain/value_objects/media_key';
import { indexedDbTitleRepository } from '../../../../src/infrastructure/repositories/indexeddb/indexeddb_title_repository';
import { evictExcess } from '../../../../src/infrastructure/repositories/indexeddb/stored_titles_limit';
import { flatten, titleFrom, type FlatEntry, key as testKey } from '../../../fixtures/builders/media';
import { RatedTitle } from '../../../../src/domain/entities/rated_title';

function key(id: string): MediaKey {
  const [type, value] = id.split(':');
  return testKey(type === 'tv' ? 'tv' : 'movie', value ?? '');
}

// Reads and writes flat records through the repository port.
function indexedDbRatings(factory: IDBFactory | undefined) {
  const repository: RatedTitleRepository = indexedDbTitleRepository(factory);
  return {
    async read(id: string): Promise<FlatEntry | null> {
      const found = await repository.find(key(id));
      if (found.status === 'unavailable') throw new Error('unavailable');
      return found.status === 'found' ? flatten(found.title) : null;
    },
    write: (id: string, entry: FlatEntry) => repository.save(titleFrom(key(id), entry)),
    clear: () => repository.clear(),
  };
}

test('the repository round-trips entries across connections and clears committed data', async () => {
  const db = new IDBFactory();
  const first = indexedDbRatings(db);
  const second = indexedDbRatings(db);
  const value = { imdb: '8.0', kp: null, expires: 1234, retryAfter: 2345 };
  assert.equal(await first.read('movie:1'), null);
  await first.write('movie:1', value);
  assert.deepEqual(await second.read('movie:1'), value);
  await second.clear();
  assert.equal(await first.read('movie:1'), null);
});

// Install the released v1 layout without calling the current repository or its schema.
async function openVersionOne(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('lampa-poster-ratings', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('ratings').createIndex('expires', 'expires');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

test('the repository reads an existing v1 record after reopening the database', async () => {
  const factory = new IDBFactory();
  const legacy = await openVersionOne(factory);
  await new Promise<void>((resolve, reject) => {
    const tx = legacy.transaction('ratings', 'readwrite');
    tx.objectStore('ratings').put({ expires: 1700000000000, imdb: '8.6', kp: null }, 'tv:42');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  legacy.close();
  assert.deepEqual(await indexedDbRatings(factory).read('tv:42'), {
    expires: 1700000000000, imdb: '8.6', kp: null,
  });
});

test('a fully populated title is written with exactly the v1 fields', async () => {
  const factory = new IDBFactory();
  const value = { imdb: null, kp: '8.1', expires: 1000, retryAfter: 2000, partialCard: true as const, lastCard: { imdb: null, kp: '8.1' } };
  await indexedDbRatings(factory).write('movie:1', value);
  const db = await openVersionOne(factory);
  try {
    const stored = await new Promise<unknown>((resolve, reject) => {
      const request = db.transaction('ratings').objectStore('ratings').get('movie:1');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    // The independent v1 layout: no key, entity or application field leaks into the record.
    assert.deepEqual(stored, { imdb: null, kp: '8.1', expires: 1000, retryAfter: 2000, partialCard: true, lastCard: { imdb: null, kp: '8.1' } });
  } finally { db.close(); }
});

test('an unexpectedly closed database reopens for concurrent reads and writes', async () => {
  let database!: IDBDatabase;
  let opens = 0;
  class RecordingFactory extends IDBFactory {
    override open(name: string, version?: number) {
      opens++;
      const request = super.open(name, version);
      request.addEventListener('success', () => { database = request.result; });
      return request;
    }
  }
  const repository = indexedDbRatings(new RecordingFactory());
  const entry = { imdb: '8.0', kp: null, expires: 1234 };
  await repository.write('movie:1', entry);
  const closed = new Promise<void>(resolve => database.addEventListener('close', () => resolve(), { once: true }));
  // @ts-expect-error fake-indexeddb 6.2.8 declares a constructor but closes a database instance.
  forceCloseDatabase(database);
  await closed;
  const [read] = await Promise.all([repository.read('movie:1'), repository.write('tv:2', entry)]);
  assert.deepEqual(read, entry);
  assert.deepEqual(await repository.read('tv:2'), entry);
  assert.equal(opens, 2);
});

test('writing at the disk limit evicts the earliest expiry and keeps 10000 titles', async () => {
  const factory = new IDBFactory();
  const db = await openVersionOne(factory);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('ratings', 'readwrite');
    const store = tx.objectStore('ratings');
    for (let i = 0; i < 10000; i++) store.put({ imdb: '7.0', kp: null, expires: 10000 - i }, 'movie:' + i);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  db.close();
  const repo = indexedDbRatings(factory);
  await repo.write('tv:42', { imdb: '8.0', kp: null, expires: 15000 });
  assert.equal(await repo.read('movie:9999'), null);
  assert.equal((await repo.read('movie:9998'))?.expires, 2);
  assert.equal((await repo.read('tv:42'))?.imdb, '8.0');
});

test('unindexed records still count toward the persistent cache limit', async () => {
  const factory = new IDBFactory();
  const db = await openVersionOne(factory);
  try {
    const tx = db.transaction('ratings', 'readwrite');
    const store = tx.objectStore('ratings');
    for (let i = 0; i < 10000; i++) store.put({ imdb: null }, 'legacy:' + i);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const repo = indexedDbRatings(factory);
    await repo.write('movie:42', { imdb: '8.0', kp: null, expires: 1000 });
    const count = db.transaction('ratings').objectStore('ratings').count();
    assert.equal(await new Promise<number>((resolve, reject) => {
      count.onsuccess = () => resolve(count.result);
      count.onerror = () => reject(count.error);
    }), 10000);
    assert.equal((await repo.read('movie:42'))?.imdb, '8.0');
  } finally { db.close(); }
});

test('a storage failure is reported as unavailable rather than as a missing title', async () => {
  const repository = indexedDbTitleRepository(undefined);
  assert.deepEqual(await repository.find(testKey('movie', '1')), { status: 'unavailable' });
  await assert.rejects(repository.clear(), { name: 'RatingsStorageError', kind: 'unavailable' });
});

test('an undecodable record is absent', async () => {
  const factory = new IDBFactory();
  const db = await openVersionOne(factory);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('ratings', 'readwrite');
    tx.objectStore('ratings').put({ imdb: '8.0', expires: 'later' }, 'movie:5');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  db.close();
  assert.deepEqual(await indexedDbTitleRepository(factory).find(testKey('movie', '5')), { status: 'absent' });
});

const film: MediaKey = testKey('movie', '42');
const committed = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });

test('a fresh install creates the v1 expires index on the expires field', async () => {
  const factory = new IDBFactory();
  await indexedDbTitleRepository(factory).save(titleFrom(film, { imdb: '8.0', kp: null, expires: 5 }));
  const db = await openVersionOne(factory);
  try {
    const store = db.transaction('ratings').objectStore('ratings');
    assert.deepEqual([...store.indexNames], ['expires']);
    assert.equal(store.index('expires').keyPath, 'expires');
  } finally { db.close(); }
});

test('a stored score outside the range is unknown and a non-finite expiry is no record', async () => {
  const factory = new IDBFactory();
  const repository = indexedDbTitleRepository(factory);
  await repository.save(RatedTitle.unseen(film));
  const db = await openVersionOne(factory);
  const tx = db.transaction('ratings', 'readwrite');
  tx.objectStore('ratings').put({ imdb: 'abc', kp: '11.0', expires: 5 }, 'movie:42');
  tx.objectStore('ratings').put({ imdb: '8.0', kp: null, expires: NaN }, 'tv:42');
  await committed(tx);
  db.close();
  const found = await repository.find(film);
  assert.equal(found.status, 'found');
  if (found.status === 'found') assert.deepEqual([found.title.ratings.imdb, found.title.ratings.kp], [null, null]);
  assert.deepEqual(await repository.find(testKey('tv', '42')), { status: 'absent' });
});

test('evicting unindexed rows never deletes the title being written', async () => {
  const factory = new IDBFactory();
  const repository = indexedDbTitleRepository(factory);
  await repository.save(RatedTitle.unseen(testKey('tv', '1')));
  const db = await openVersionOne(factory);
  const tx = db.transaction('ratings', 'readwrite');
  for (let i = 0; i < 10000; i++) tx.objectStore('ratings').put({ imdb: null }, 'zzz:' + i);
  await committed(tx);
  db.close();
  await repository.save(titleFrom(film, { imdb: '8.0', kp: null, expires: 1000 }));
  assert.equal((await repository.find(film)).status, 'found');
});

test('a v1 record without a coverage field covers IMDb and Kinopoisk, and a narrower coverage is stored', async () => {
  const factory = new IDBFactory();
  const legacy = await openVersionOne(factory);
  const tx = legacy.transaction('ratings', 'readwrite');
  tx.objectStore('ratings').put({ imdb: '8.6', kp: '7.0', expires: 5000 }, 'movie:7');
  await committed(tx);
  legacy.close();
  const repository = indexedDbTitleRepository(factory);
  const found = await repository.find(testKey('movie', '7'));
  assert.ok(found.status === 'found');
  assert.deepEqual(found.title.snapshot().coverage, ['imdb', 'kp']);
  await repository.save(titleFrom(film, { imdb: '8.0', kp: null, expires: 5, sources: ['imdb'] }));
  const db = await openVersionOne(factory);
  try {
    const stored = await new Promise<unknown>((resolve, reject) => {
      const request = db.transaction('ratings').objectStore('ratings').get('movie:42');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    assert.deepEqual(stored, { imdb: '8.0', kp: null, expires: 5, sources: ['imdb'] });
  } finally { db.close(); }
});

test('a narrower coverage survives a round trip through IndexedDB', async () => {
  const repository = indexedDbTitleRepository(new IDBFactory());
  await repository.save(titleFrom(film, { imdb: '8.0', kp: null, expires: 5, sources: ['imdb'] }));
  const found = await repository.find(film);
  assert.ok(found.status === 'found');
  assert.deepEqual(found.title.snapshot().coverage, ['imdb']);
});

test('unknown stored coverage names are dropped', async () => {
  const factory = new IDBFactory();
  await indexedDbTitleRepository(factory).save(RatedTitle.unseen(testKey('movie', '1')));
  const db = await openVersionOne(factory);
  const tx = db.transaction('ratings', 'readwrite');
  tx.objectStore('ratings').put({ imdb: '8.0', kp: null, expires: 5, sources: ['imdb', 'tvdb'] }, 'movie:42');
  await committed(tx);
  db.close();
  const found = await indexedDbTitleRepository(factory).find(film);
  assert.ok(found.status === 'found');
  assert.deepEqual(found.title.snapshot().coverage, ['imdb']);
});

test('a record whose expiry is not a number is no record', async () => {
  const factory = new IDBFactory();
  await indexedDbTitleRepository(factory).save(RatedTitle.unseen(testKey('movie', '1')));
  const db = await openVersionOne(factory);
  const tx = db.transaction('ratings', 'readwrite');
  tx.objectStore('ratings').put({ imdb: '8.0', kp: null, expires: '5' }, 'movie:42');
  await committed(tx);
  db.close();
  assert.deepEqual(await indexedDbTitleRepository(factory).find(film), { status: 'absent' });
});

test('eviction removes the next earliest title when the written one expires first', async () => {
  const factory = new IDBFactory();
  const repository = indexedDbTitleRepository(factory);
  await repository.save(RatedTitle.unseen(testKey('tv', '1')));
  const db = await openVersionOne(factory);
  const tx = db.transaction('ratings', 'readwrite');
  const store = tx.objectStore('ratings');
  store.delete('tv:1');
  for (let i = 0; i < 9999; i++) store.put({ imdb: null, kp: null, expires: 1000 + i }, 'a:' + i);
  store.put({ imdb: null, kp: null, expires: 10 }, 'z:victim');
  await committed(tx);
  db.close();
  // 10000 rows, plus the written film = 10001; the film expires before every other row.
  await repository.save(titleFrom(film, { imdb: '8.0', kp: null, expires: 5 }));
  const check = await openVersionOne(factory);
  const present = (id: string) => new Promise<boolean>(resolve => {
    const request = check.transaction('ratings').objectStore('ratings').count(id);
    request.onsuccess = () => resolve(request.result === 1);
  });
  const total = await new Promise<number>(resolve => { const r = check.transaction('ratings').objectStore('ratings').count(); r.onsuccess = () => resolve(r.result); });
  assert.deepEqual([await present('z:victim'), await present('a:0'), await present('movie:42'), total], [false, true, true, 10000]);
  check.close();
});

test('a store already over the limit shrinks to the limit at the next write', async () => {
  const factory = new IDBFactory();
  const db = await openVersionOne(factory);
  const tx = db.transaction('ratings', 'readwrite');
  for (let i = 0; i < 10003; i++) tx.objectStore('ratings').put({ imdb: '7.0', kp: null, expires: 20000 - i }, 'movie:' + i);
  await committed(tx);
  db.close();
  await indexedDbRatings(factory).write('tv:42', { imdb: '8.0', kp: null, expires: 30000 });
  const check = await openVersionOne(factory);
  const total = await new Promise<number>(resolve => { const r = check.transaction('ratings').objectStore('ratings').count(); r.onsuccess = () => resolve(r.result); });
  check.close();
  assert.equal(total, 10000);
  const repository = indexedDbRatings(factory);
  assert.deepEqual(await Promise.all(['movie:10002', 'movie:9999', 'movie:9998'].map(async id => (await repository.read(id)) === null)), [true, true, false]);
});

test('eviction leaves exactly the limit when the written title is the first unindexed key', async () => {
  const factory = new IDBFactory();
  const repository = indexedDbTitleRepository(factory);
  await repository.save(RatedTitle.unseen(testKey('tv', '1')));
  const db = await openVersionOne(factory);
  const tx = db.transaction('ratings', 'readwrite');
  const store = tx.objectStore('ratings');
  store.delete('tv:1');
  for (let i = 0; i < 10000; i++) store.put({ imdb: null }, 'zzz:' + i);
  await committed(tx);
  db.close();
  await repository.save(titleFrom(film, { imdb: '8.0', kp: null, expires: 1000 }));
  const check = await openVersionOne(factory);
  const total = await new Promise<number>(resolve => { const r = check.transaction('ratings').objectStore('ratings').count(); r.onsuccess = () => resolve(r.result); });
  assert.equal(total, 10000);
  check.close();
});

// Stores a raw v1 record under `id` and returns the title the repository reads for it.
async function decodedV1(id: string, record: object) {
  const factory = new IDBFactory();
  await indexedDbTitleRepository(factory).save(RatedTitle.unseen(testKey('movie', '1')));
  const db = await openVersionOne(factory);
  const tx = db.transaction('ratings', 'readwrite');
  tx.objectStore('ratings').put(record, id);
  await committed(tx);
  db.close();
  const found = await indexedDbTitleRepository(factory).find(key(id));
  assert.ok(found.status === 'found');
  return found.title.snapshot();
}

test('a coverage of Kinopoisk alone or of no source survives a round trip', async () => {
  const repository = indexedDbTitleRepository(new IDBFactory());
  for (const sources of [['kp'], []] as const) {
    await repository.save(titleFrom(film, { imdb: null, kp: '7.0', expires: 5, sources }));
    const found = await repository.find(film);
    assert.ok(found.status === 'found');
    assert.deepEqual(found.title.snapshot().coverage, sources);
  }
});

test('stored coverage is read in the canonical source order', async () => {
  assert.deepEqual((await decodedV1('movie:42', { imdb: '8.0', kp: '7.0', expires: 5, sources: ['imdb', 'kp'] })).coverage, ['imdb', 'kp']);
  assert.deepEqual((await decodedV1('movie:42', { imdb: '8.0', kp: '7.0', expires: 5, sources: ['kp', 'imdb'] })).coverage, ['imdb', 'kp']);
});

test('a stored last card is read back with its scores', async () => {
  const state = await decodedV1('movie:42', { imdb: '8.0', kp: null, expires: 5, partialCard: true, lastCard: { imdb: '8.0', kp: null } });
  assert.deepEqual(state.lastCard, { imdb: '8.0', kp: null });
});

test('a last card without both v1 score fields is no last card', async () => {
  const state = await decodedV1('movie:42', { imdb: '8.0', kp: null, expires: 5, partialCard: true, lastCard: { imdb: '8.0' } });
  assert.deepEqual([state.partialCard, state.lastCard], [true, null]);
});

test('eviction takes the earliest indexed titles, then as many first keys as are still above the limit', async () => {
  const db = await openVersionOne(new IDBFactory());
  const tx = db.transaction('ratings', 'readwrite');
  const store = tx.objectStore('ratings');
  store.put({ imdb: '7.0', kp: null, expires: 1 }, 'i1');
  store.put({ imdb: '7.0', kp: null, expires: 2 }, 'i2');
  for (const id of ['u1', 'u2', 'u3', 'u4']) store.put({ imdb: null }, id);
  store.put({ imdb: '8.0', kp: null, expires: 3 }, 'w');
  evictExcess(store, 'w', 3);
  await committed(tx);
  const keys = db.transaction('ratings').objectStore('ratings').getAllKeys();
  assert.deepEqual(await new Promise(resolve => { keys.onsuccess = () => resolve(keys.result); }), ['u3', 'u4', 'w']);
  db.close();
});

import { decodeTitle } from '../../../../src/infrastructure/repositories/indexeddb/schema/ratings_v1';

test('malformed legacy metadata never becomes a retry, partial observation or card', () => {
  const film = key('movie:1');
  for (const raw of [null, 1, 'text', { expires: '4' }]) assert.equal(decodeTitle(raw, film), null);
  for (const partialCard of [false, 1, 'true']) {
    const title = decodeTitle({ expires: 5, partialCard, retryAfter: '2', lastCard: 'invalid' }, film)!;
    assert.deepEqual([title.retry, title.partialCard, title.lastCard], [null, false, null]);
  }
});

test('eviction stops reading keys once the exact excess is removed', () => {
  for (const count of [2, 3]) {
    const total = { result: count, onsuccess() {} };
    const oldest = { result: ['movie:1'], onsuccess() {} };
    const deleted: string[] = [];
    let indexed = 0;
    evictExcess({
      count: () => total, index() { indexed++; return { getAllKeys: () => oldest }; },
      delete: (id: string) => deleted.push(id), getAllKeys: () => assert.fail('unnecessary full store scan'),
    } as unknown as IDBObjectStore, 'movie:2', 2);
    total.onsuccess();
    oldest.onsuccess();
    assert.equal(indexed, count - 2);
    assert.deepEqual(deleted, count === 3 ? ['movie:1'] : []);
  }
});
