import type { Attempt } from '../../../src/application/session/lookup_admission';
import { RequestError } from '../../../src/application/ports/system/query_engine';
import { dispatch } from '../../../src/infrastructure/system/dispatch';
import { flows } from '../../../src/application/session/flows';
import { engine as lifecycle } from '../../../src/infrastructure/system/machine';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../../src/infrastructure/system/query_engine';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { createRefreshQueue } from '../../../src/application/session/refresh_queue';
import { key } from '../../fixtures/builders/media';
import { settle } from '../../fixtures/fakes/manual_scheduler';

test('reopening a card in the completion microtask cannot strand both CUB slots', async () => {
  for (let delay = 1; delay <= 10; delay++) {
    const queue = createRefreshQueue<number>(
      createCacheEpoch(),
      { report() {} },
      engine.requests(),
      flows(lifecycle).createJob,
      dispatch
    );
    const received: number[] = [];
    for (const id of [1, 2]) {
      queue.subscribe(
        key('movie', id),
        () => {},
        async () => id
      );
      for (let i = 0; i < delay; i++) await Promise.resolve();
      queue.subscribe(
        key('movie', id),
        () => {},
        async () => id
      );
      await settle(1);
    }
    for (const id of [3, 4])
      queue.subscribe(
        key('movie', id),
        value => received.push(value),
        async () => id
      );
    await settle(2);
    assert.deepEqual(received, [3, 4], 'lost slots after ' + delay + ' microtasks');
  }
});

test('reset interrupts a transport even when the cancel handle is registered late', async () => {
  const epoch = createCacheEpoch();
  const queue = createRefreshQueue<number>(epoch, { report() {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  let stop = 0;
  let reply = 0;
  queue.subscribe(key('movie', 1), () => reply++, async (_, register) => {
    await Promise.resolve();
    register?.(() => { stop++; });
    return 8;
  });
  epoch.advance();
  queue.clear();
  await settle(2);
  assert.deepEqual({ stop, reply }, { stop: 1, reply: 0 });
});

test('a scheduler refusal discards its pending attempt without retrying in a microtask loop', async () => {
  const events: string[] = [];
  let refused = 0;
  const queue = createRefreshQueue<number>(
    createCacheEpoch(), { report(event) { events.push(event.code); } }, engine.requests(), flows(lifecycle).createJob,
    capacity => {
      const pool = dispatch(capacity);
      return {
        async add(run) {
          if (refused++ === 0) throw new Error('scheduler unavailable');
          return pool.add(run);
        },
      };
    }
  );
  queue.subscribe(key('movie', 1), () => events.push('stale'), async () => 1);
  await settle(2);
  queue.subscribe(key('movie', 1), () => events.push('fresh'), async () => 2);
  await settle(2);
  assert.deepEqual(events, ['ratings_lookup.failed', 'fresh']);
});

test('a late registration after the last listener left stops before a new transport may start', async () => {
  const queue = createRefreshQueue<number>(createCacheEpoch(), { report() {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  let start!: () => void;
  let admitted = false;
  const leave = queue.subscribe(key('movie', 1), () => {}, async (_, register) => {
    await new Promise<void>(resolve => { start = resolve; });
    let stopped = false;
    const detach = register?.(() => { stopped = true; });
    detach?.();
    admitted = !stopped;
    return 1;
  });
  leave();
  start();
  await settle();
  assert.equal(admitted, false);
});

test('a failed last join releases the abandoned interruptible owner', async () => {
  const requests = engine.requests<Attempt, number>();
  let joins = 0, stops = 0;
  const queue = createRefreshQueue<number>(createCacheEpoch(), { report() {} }, {
    ...requests,
    run(id, work) {
      if (++joins === 2) return Promise.reject(new RequestError('failed'));
      return requests.run(id, work);
    },
  }, flows(lifecycle).createJob, dispatch);
  const leave = queue.subscribe(key('movie', 1), () => {}, async (_, register) => {
    await new Promise<void>(resolve => { register?.(() => { stops++; resolve(); }); });
    return 8;
  });
  queue.joinRunning?.(key('movie', 1), () => {});
  leave();
  await settle();
  const stopped = stops;
  queue.clear();
  assert.equal(stopped, 1);
});

test('a provider losing singleflight cannot manufacture a response from a join', async () => {
  const calls: string[] = [];
  let release!: () => void;
  const pool = engine.requests<Attempt, number>();
  const queue = createRefreshQueue<number>(createCacheEpoch(), { report(event) { calls.push(event.code); } }, {
    ...pool, run(_id, work) { return work(() => {}); },
  }, flows(lifecycle).createJob, dispatch);
  queue.subscribe(key('movie', 1), () => calls.push('result'), async () => {
    await new Promise<void>(ok => { release = ok; }); return 7;
  });
  queue.joinRunning?.(key('movie', 1), () => calls.push('fake'));
  await settle();
  release();
  await settle();
  assert.ok(calls.includes('ratings_lookup.failed'));
  assert.ok(!calls.includes('fake'));
});

test('a stale interrupt detacher cannot disarm the next stage', async () => {
  const queue = createRefreshQueue<number>(createCacheEpoch(), { report() {} }, engine.requests(), flows(lifecycle).createJob, dispatch);
  const stopped: string[] = [];
  const leave = queue.subscribe(key('movie', 1), () => {}, async (_, register) => {
    const old = register!(() => stopped.push('early'));
    await new Promise<void>(ok => {
      register!(() => { stopped.push('late'); ok(); });
      old();
    });
    return 7;
  });
  leave();
  await settle();
  assert.deepEqual(stopped, ['late']);
});
