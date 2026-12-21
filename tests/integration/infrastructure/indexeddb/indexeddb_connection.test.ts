import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { indexedDbTitleRepository } from '../../../../src/infrastructure/repositories/indexeddb/indexeddb_title_repository';
import { key, titleFrom } from '../../../fixtures/builders/media';

const film = key('movie', '42');
const someTitle = () => titleFrom(film, { imdb: '8.0', kp: null, expires: 5 });
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const failure = (promise: Promise<unknown>) => promise.then(() => assert.fail('expected a failure'), (error: unknown) => error as { kind?: string; reason?: unknown });

interface OpenAttempt {
  result?: { close(): void };
  onsuccess?: () => void;
  onblocked?: () => void;
  onerror?: () => void;
}

interface Database {
  close(): void;
  transaction(store: string, mode: string): Transaction;
  onversionchange?: () => void;
  onclose?: () => void;
}

interface Transaction {
  error?: DOMException;
  objectStore(): object;
  abort(): void;
  onabort?: () => void;
  oncomplete?: () => void;
}

interface Record_ { opens: number; closes: number; aborts: number; modes: string[]; dbs: Database[] }

// A database whose transactions follow a script, to reach the paths fake-indexeddb cannot.
function scriptedFactory(script: (tx: Transaction) => void, options: { abort?: () => void; transaction?: () => void; count?: () => void } = {}) {
  const record: Record_ = { opens: 0, closes: 0, aborts: 0, modes: [], dbs: [] };
  const factory = {
    open() {
      record.opens++;
      const request: OpenAttempt = {};
      const db: Database = {
        transaction(_store: string, mode: string) {
          options.transaction?.();
          record.modes.push(mode);
          const tx: Transaction = {
            objectStore: () => ({ get: () => ({}), put: () => ({}), count: () => { options.count?.(); return {}; }, clear: () => ({}) }),
            abort() { record.aborts++; options.abort?.(); queueMicrotask(() => tx.onabort?.()); },
          };
          queueMicrotask(() => script(tx));
          return tx;
        },
        close() { record.closes++; },
      };
      record.dbs.push(db);
      queueMicrotask(() => { request.result = db; request.onsuccess?.(); });
      return request;
    },
  } as unknown as IDBFactory;
  return { factory, record };
}
const completes = (tx: Transaction) => tx.oncomplete?.();

test('a failed open reports the cause and is retried by the next operation', async () => {
  const existing = new IDBFactory();
  await new Promise<void>((resolve, reject) => { const r = existing.open('lampa-poster-ratings', 2); r.onsuccess = () => { r.result.close(); resolve(); }; r.onerror = () => reject(r.error); });
  const fresh = new IDBFactory();
  let calls = 0;
  const factory = { open(name: string, version?: number) { return calls++ === 0 ? existing.open(name, version) : fresh.open(name, version); } } as unknown as IDBFactory;
  const repository = indexedDbTitleRepository(factory);
  const error = await failure(repository.save(someTitle()));
  assert.equal(error.kind, 'unavailable');
  assert.equal((error.reason as DOMException).name, 'VersionError');
  await repository.save(someTitle());
  assert.equal((await repository.find(film)).status, 'found');
});

test('a factory that throws reports unavailable with what it threw', async () => {
  const denied = new DOMException('denied', 'SecurityError');
  const error = await failure(indexedDbTitleRepository({ open() { throw denied; } } as unknown as IDBFactory).clear());
  assert.deepEqual([error.kind, error.reason], ['unavailable', denied]);
});

test('an absent factory reports unavailable without a cause', async () => {
  const error = await failure(indexedDbTitleRepository(undefined).clear());
  assert.deepEqual([error.kind, error.reason], ['unavailable', undefined]);
});

test('a transaction the database refuses to start reports unavailable with the cause', async () => {
  const closing = new DOMException('closing', 'InvalidStateError');
  const { factory } = scriptedFactory(completes, { transaction: () => { throw closing; } });
  const error = await failure(indexedDbTitleRepository(factory).save(someTitle()));
  assert.deepEqual([error.kind, error.reason], ['unavailable', closing]);
});

test('a transaction that outlasts the 500 ms budget is aborted once and rejects as a timeout', async () => {
  const { factory, record } = scriptedFactory(() => {});
  const started = Date.now();
  const error = await failure(indexedDbTitleRepository(factory).save(someTitle()));
  const elapsed = Date.now() - started;
  assert.equal(error.kind, 'timeout');
  assert.equal(record.aborts, 1);
  assert.ok(elapsed >= 490 && elapsed < 900, `timed out after ${elapsed} ms`);
});

test('a transaction that finishes just inside the budget succeeds', async () => {
  const { factory, record } = scriptedFactory(tx => { setTimeout(() => tx.oncomplete?.(), 400); });
  await assert.doesNotReject(indexedDbTitleRepository(factory).save(someTitle()));
  assert.equal(record.aborts, 0);
});

test('a transaction that finished as the budget ran out keeps its result', async () => {
  const { factory } = scriptedFactory(tx => { setTimeout(() => tx.oncomplete?.(), 600); }, { abort: () => { throw new DOMException('finished', 'InvalidStateError'); } });
  await assert.doesNotReject(indexedDbTitleRepository(factory).save(someTitle()));
});

test('an aborted transaction rejects as aborted with the transaction error', async () => {
  const quota = new DOMException('full', 'QuotaExceededError');
  const { factory } = scriptedFactory(tx => { tx.error = quota; tx.onabort?.(); });
  const error = await failure(indexedDbTitleRepository(factory).save(someTitle()));
  assert.deepEqual([error.kind, error.reason], ['aborted', quota]);
});

test('a finished or aborted transaction stops its budget timer', async () => {
  const completed = scriptedFactory(completes);
  await indexedDbTitleRepository(completed.factory).save(someTitle());
  const aborted = scriptedFactory(tx => tx.onabort?.());
  await failure(indexedDbTitleRepository(aborted.factory).save(someTitle()));
  await pause(600);
  assert.deepEqual([completed.record.aborts, aborted.record.aborts], [0, 0]);
});

test('a read opens a readonly transaction and a write a readwrite one', async () => {
  const { factory, record } = scriptedFactory(completes);
  const repository = indexedDbTitleRepository(factory);
  await repository.find(film);
  await repository.clear();
  assert.deepEqual(record.modes, ['readonly', 'readwrite']);
});

test('an open that never answers rejects as a timeout', async () => {
  const factory = { open: () => ({}) } as unknown as IDBFactory;
  await assert.rejects(indexedDbTitleRepository(factory).save(someTitle()), { kind: 'timeout' });
});

test('a blocked open rejects at once instead of waiting for the budget', async () => {
  const request: OpenAttempt = {};
  const factory = { open: () => { queueMicrotask(() => request.onblocked?.()); return request; } } as unknown as IDBFactory;
  const started = Date.now();
  await assert.rejects(indexedDbTitleRepository(factory).save(someTitle()), { kind: 'timeout' });
  assert.ok(Date.now() - started < 300);
});

test('a database another tab wants to upgrade is closed and reopened by the next operation', async () => {
  const { factory, record } = scriptedFactory(completes);
  const repository = indexedDbTitleRepository(factory);
  await repository.clear();
  record.dbs[0]!.onversionchange!();
  await repository.clear();
  assert.deepEqual([record.closes, record.opens], [1, 2]);
});

test('a late close of a replaced database keeps the connection that replaced it', async () => {
  const { factory, record } = scriptedFactory(completes);
  const repository = indexedDbTitleRepository(factory);
  await repository.clear();
  record.dbs[0]!.onclose!();
  await repository.clear();
  record.dbs[0]!.onversionchange!();
  await repository.clear();
  assert.equal(record.opens, 2);
});

test('another tab upgrading the database is not blocked by this connection', async () => {
  const factory = new IDBFactory();
  const repository = indexedDbTitleRepository(factory);
  await repository.save(someTitle());
  const upgraded = await new Promise<boolean>(resolve => {
    const request = factory.open('lampa-poster-ratings', 2);
    request.onsuccess = () => { request.result.close(); resolve(true); };
    request.onblocked = () => resolve(false);
    request.onerror = () => resolve(false);
  });
  assert.equal(upgraded, true);
});

test('a synchronous eviction failure rolls back the put already issued in this transaction', async () => {
  const { factory: scripted, record } = scriptedFactory(completes, {
    count() { throw new DOMException('count failed', 'InvalidStateError'); },
  });
  const result = await failure(indexedDbTitleRepository(scripted).save(someTitle()));
  assert.equal(result.kind, 'unavailable');
  assert.equal(record.aborts, 1);
});

test('a silent open can be retried and its late success cannot replace the recovered connection', async () => {
  const late: OpenAttempt = {};
  const { factory: healthy, record } = scriptedFactory(completes);
  let opens = 0, closed = 0;
  const factory = { open() { return ++opens === 1 ? late : healthy.open('test'); } } as unknown as IDBFactory;
  const repository = indexedDbTitleRepository(factory);
  await assert.rejects(repository.clear(), { kind: 'timeout' });
  await repository.clear();
  late.result = { close() { closed++; } };
  late.onsuccess!();
  await repository.clear();
  assert.deepEqual([opens, closed, record.modes.length], [2, 1, 2]);
});

test('a failed transaction abort with no completion event still releases the storage queue', async () => {
  const { factory } = scriptedFactory(() => {}, { abort() { throw new Error('bridge unavailable'); } });
  const result = await Promise.race([
    failure(indexedDbTitleRepository(factory).clear()).then(reason => reason.kind),
    pause(850).then(() => 'stuck'),
  ]);
  assert.equal(result, 'timeout');
});

test('two silent opens cap queued work and a late failure cannot reset the next opener', async () => {
  const requests: OpenAttempt[] = [];
  const factory = { open() { const open = {}; requests.push(open); return open; } } as unknown as IDBFactory;
  const repo = indexedDbTitleRepository(factory);
  await assert.rejects(repo.clear(), { kind: 'timeout' });
  await assert.rejects(repo.clear(), { kind: 'timeout' });
  await assert.rejects(repo.clear(), { kind: 'timeout' });
  assert.equal(requests.length, 2);
  requests[0]!.onerror!();
  await assert.rejects(repo.clear(), { kind: 'timeout' });
  assert.equal(requests.length, 3);
});

test('a finished transaction that loses its final event cannot occupy the write queue forever', async () => {
  const { factory } = scriptedFactory(() => {}, { abort() { throw new DOMException('finished', 'InvalidStateError'); } });
  await assert.rejects(indexedDbTitleRepository(factory).clear(), { kind: 'timeout' });
});

test('a late timeout callback cannot remove a connection that has since opened', async () => {
  const { factory, record } = scriptedFactory(completes);
  const repo = indexedDbTitleRepository(factory);
  const original = globalThis.setTimeout;
  let expire!: () => void;
  try {
    Object.assign(globalThis, { setTimeout(handler: () => void) { expire = handler; return 0; } });
    const first = repo.clear();
    const stale = expire;
    await first;
    stale();
    await repo.clear();
    assert.equal(record.opens, 1);
  } finally { globalThis.setTimeout = original; }
});

async function withStorageTimers(run: (timers: Set<() => void>, tick: () => Promise<void>) => Promise<void>) {
  const timers = new Set<() => void>();
  const original = { setTimeout, clearTimeout };
  Object.assign(globalThis, {
    setTimeout(callback: () => void) { timers.add(callback); return callback; },
    clearTimeout(callback: () => void) { timers.delete(callback); },
  });
  try { await run(timers, () => new Promise(resolve => original.setTimeout(resolve, 0))); }
  finally { Object.assign(globalThis, original); }
}

test('each terminal open event releases its timer and a late error preserves the current connection', async () => {
  await withStorageTimers(async timers => {
    for (const event of ['onblocked', 'onerror'] as const) {
      const request: OpenAttempt = {};
      const repo = indexedDbTitleRepository({ open: () => request } as unknown as IDBFactory);
      const pending = failure(repo.clear());
      request[event]!();
      await pending;
      assert.equal(timers.size, 0, event);
    }
    const late: OpenAttempt = {};
    let opens = 0;
    const healthy = scriptedFactory(completes);
    const repo = indexedDbTitleRepository({ open() { return ++opens === 1 ? late : healthy.factory.open('test'); } } as unknown as IDBFactory);
    const first = failure(repo.clear());
    const expire = [...timers][0]!;
    timers.delete(expire);
    expire();
    await first;
    await repo.clear();
    assert.equal(timers.size, 0);
    late.onerror!();
    await repo.clear();
    assert.equal(opens, 2);
    assert.equal(timers.size, 0);
  });
});

test('only InvalidStateError gets a grace period for a delayed completion', async () => {
  for (const problem of [new DOMException('unavailable', 'AbortError'), Object.assign(Error(), { name: 'InvalidStateError' })]) {
    const { factory } = scriptedFactory(tx => { setTimeout(() => tx.oncomplete?.(), 620); }, { abort() { throw problem; } });
    await assert.rejects(indexedDbTitleRepository(factory).clear(), { kind: 'timeout' });
  }
});

test('all storage deadline paths settle even when the host never delivers a final event', async () => {
  await withStorageTimers(async (timers, tick) => {
    const silent = { open: () => ({}) } as unknown as IDBFactory;
    const hanging = scriptedFactory(() => {}).factory;
    const finished = scriptedFactory(() => {}, { abort() { throw new DOMException('finished', 'InvalidStateError'); } }).factory;
    for (const factory of [silent, hanging, finished]) {
      const outcome: string[] = [];
      void failure(indexedDbTitleRepository(factory).clear()).then(reason => outcome.push(String(reason.kind)));
      // Drain the open and transaction microtasks before advancing each deadline.
      for (let step = 0; step < 3; step++) {
        await tick();
        for (const expire of [...timers]) {
          timers.delete(expire);
          expire();
        }
      }
      assert.deepEqual(outcome, ['timeout']);
      assert.equal(timers.size, 0);
    }
  });
});
