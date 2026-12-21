import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../../src/infrastructure/system/query_engine';
import { RequestError, type QueryEngine, type Requests, type Records } from '../../../src/application/ports/system/query_engine';
import { titleId } from '../../fixtures/builders/media';
import { settle } from '../../fixtures/fakes/manual_scheduler';
const movie = titleId(42),
  tv = titleId(42, 'tv');
const backend: QueryEngine = engine;
test('the first paint reads the latest object synchronously, separated by type and session', () => {
  const cache: Records<typeof movie, object> = backend.records();
  const a = {},
    b = {};
  cache.put(movie, a);
  cache.put(tv, a);
  cache.put(movie, b);
  assert.equal(cache.get(movie), b);
  assert.equal(cache.get(tv), a);
  assert.equal(backend.records().get(movie), undefined);
  cache.remove(movie);
  assert.equal(cache.get(movie), undefined);
  assert.equal(cache.get(tv), a);
  cache.clear();
  assert.equal(cache.get(tv), undefined);
});
test('two cards share one attempt, a series runs separately, and a later refresh can replace the result', async () => {
  const q: Requests<typeof movie, number> = backend.requests();
  let starts = 0,
    resolve!: (x: number) => void;
  const first = q.run(movie, () => {
    starts++;
    return new Promise<number>(r => (resolve = r));
  });
  const second = q.run(movie, async () => {
    starts++;
    return 100;
  });
  const series = q.run(tv, async () => {
    starts++;
    return 7;
  });
  await settle(1);
  assert.equal(starts, 2);
  resolve(8);
  assert.deepEqual(await Promise.all([first, second, series]), [8, 8, 7]);
  assert.equal(await q.run(movie, async () => 9), 9);
  assert.equal(q.pending(), 0);
});
test('cancellation notifies the transport once, settles all waiters and isolates an immediate retry', async () => {
  const q = backend.requests<typeof movie, number>();
  let calls = 0,
    late!: (n: number) => void;
  const first = q.run(movie, onStop => {
    onStop(() => calls++);
    return new Promise<number>(r => (late = r));
  });
  const second = q.run(movie, async () => 100);
  const cancelled = (e: unknown) => e instanceof RequestError && e.code() === 'request.cancelled';
  const waits = [assert.rejects(first, cancelled), assert.rejects(second, cancelled)];
  await settle(1);
  q.cancel(movie);
  q.cancel(movie);
  const retry = q.run(movie, async () => 9);
  late(1);
  await Promise.all(waits);
  assert.equal(calls, 1);
  assert.equal(await retry, 9);
  assert.equal(q.pending(), 0);
});
test('a failed attempt is typed and does not poison the next attempt', async () => {
  const q = backend.requests<typeof movie, number>();
  await assert.rejects(
    q.run(movie, async () => {
      throw Error('failure');
    }),
    e => e instanceof RequestError && e.code() === 'request.failed'
  );
  assert.equal(await q.run(movie, async () => 9), 9);
  assert.equal(q.pending(), 0);
});
test('reset interrupts both keys and discards every stale result', async () => {
  const q = backend.requests<typeof movie, number>();
  let calls = 0;
  const jobs = [movie, tv].map(k =>
    assert.rejects(
      q.run(k, stop => {
        stop(() => calls++);
        return new Promise<number>(() => {});
      }),
      e => e instanceof RequestError && e.kind === 'cancelled'
    )
  );
  await settle(1);
  q.clear();
  await Promise.all(jobs);
  assert.equal(calls, 2);
  assert.equal(q.pending(), 0);
});
test('a same-turn handoff starts synchronously and delivers subscribers in registration order', async () => {
  const q = backend.requests<typeof movie, number>();
  const events: string[] = [];
  const a = q
    .run(movie, async () => {
      events.push('start');
      return 42;
    })
    .then(() => events.push('a'));
  const b = q.run(movie, async () => 0).then(() => events.push('b'));
  assert.deepEqual(events, ['start']);
  await Promise.all([a, b]);
  assert.deepEqual(events, ['start', 'a', 'b']);
});
test('a synchronous reset cannot leak an active transport', async () => {
  const q = backend.requests<typeof movie, number>();
  let stopped = 0;
  const a = q.run(movie, stop => {
    stop(() => stopped++);
    return new Promise<number>(() => {});
  });
  const ended = assert.rejects(a, e => e instanceof RequestError && e.kind === 'cancelled');
  q.clear();
  await ended;
  assert.equal(stopped, 1);
  assert.equal(q.pending(), 0);
});

test('late cancellation subscribers are notified immediately and missing records can be removed twice', async () => {
  const data = engine.records<string, object>();
  data.put('old', {});
  data.remove('old');
  data.remove('old');
  assert.equal(data.get('old'), undefined);
  const pool = engine.requests<string, number>();
  let stop!: (cancel: () => void) => void;
  const call = pool.run('task', onStop => { stop = onStop; return new Promise<number>(() => {}); });
  pool.clear();
  await assert.rejects(call, { kind: 'cancelled' });
  let notified = 0;
  stop(() => { notified++; });
  assert.equal(notified, 1);
});

test('a reset during work registration rejects with a typed cancellation', async () => {
  const q = backend.requests<typeof movie, number>();
  const result = q.run(movie, async () => {
    q.clear();
    return 1;
  });
  await assert.rejects(result, error => error instanceof RequestError && error.kind === 'cancelled');
  assert.equal(q.pending(), 0);
});

test('transport cancellation releases the native listener after the first notification', async () => {
  const q = backend.requests<typeof movie, number>();
  const proto = AbortSignal.prototype;
  const previous = Object.getOwnPropertyDescriptor(proto, 'addEventListener');
  const original = Reflect.get(proto, 'addEventListener');
  const calls: AbortSignal[] = [];
  let stopped = 0;
  try {
    AbortSignal.prototype.addEventListener = function (this: AbortSignal, ...args: Parameters<typeof original>) {
      if (args[0] === 'abort') calls.push(this);
      original.apply(this, args);
    };
    const pending = q.run(movie, stop => {
      stop(() => stopped++);
      return new Promise<number>(() => {});
    });
    q.cancel(movie);
    await assert.rejects(pending, { kind: 'cancelled' });
    assert.ok(calls.length);
    for (const signal of calls) signal.dispatchEvent(new Event('abort'));
    assert.equal(stopped, 1);
  } finally {
    if (previous) Object.defineProperty(proto, 'addEventListener', previous);
    else Reflect.deleteProperty(proto, 'addEventListener');
  }
});
