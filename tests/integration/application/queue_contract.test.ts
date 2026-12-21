import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { createRefreshQueue } from '../../../src/application/session/refresh_queue';
import { flows } from '../../../src/application/session/flows';
import { engine as machine } from '../../../src/infrastructure/system/machine';
import { dispatch } from '../../../src/infrastructure/system/dispatch';
import { engine } from '../../../src/infrastructure/system/query_engine';
import type { Attempt } from '../../../src/application/session/lookup_admission';
import type { RegisterCancellation } from '../../../src/application/ports/external/ratings_source';
import type { Signal } from '../../../src/application/ports/system/lifecycle';
import { key } from '../../fixtures/builders/media';
import { settle } from '../../fixtures/fakes/manual_scheduler';

const movie = key('movie', 1);

function queue(refuse = false) {
  const events: Signal[] = [];
  const cancelled: Attempt[] = [];
  const epoch = createCacheEpoch();
  const requests = engine.requests<Attempt, number>();
  const gate = createRefreshQueue<number>(epoch, { report() {} }, {
    ...requests,
    cancel(attempt) { cancelled.push(attempt); requests.cancel(attempt); },
    run(attempt, work) {
      if (refuse) return Promise.reject(Error('refused'));
      return requests.run(attempt, work);
    },
  }, () => {
    const job = flows(machine).createJob();
    return { ...job, send(signal) { events.push(signal); job.send(signal); } };
  }, dispatch);
  return { gate, events, cancelled, epoch, pending: () => requests.pending() };
}

test('withdrawing queued work releases the request immediately while a default subscriber outranks preloads', async () => {
  const { gate, cancelled, pending } = queue();
  const starts: number[] = [];
  let release!: () => void;
  const barrier = new Promise<void>(ok => { release = ok; });
  const start = (i: number, background = false) => gate.subscribe(key('movie', i), () => {}, async () => {
    starts.push(i);
    await barrier;
    return i;
  }, background ? () => 'background' : undefined);
  start(1); start(2);
  const close = start(3);
  assert.equal(pending(), 3);
  close(); close();
  assert.equal(pending(), 2);
  assert.deepEqual(cancelled.map(x => x.id), ['movie:3']);
  start(4, true); start(5);
  release();
  await settle();
  assert.deepEqual(starts, [1, 2, 5, 4]);
  assert.equal(pending(), 0);
});

test('a hold acquired during grace protects a live transport until its final release', async () => {
  const { gate, cancelled, events } = queue();
  let interrupted = 0;
  const close = gate.subscribe(movie, () => {}, (_, register) => new Promise(resolve => {
    register!(() => { interrupted++; resolve(1); });
  }));
  close();
  const release = gate.hold!(movie);
  await settle();
  assert.equal(interrupted, 0);
  release();
  await settle();
  assert.equal(interrupted, 1);
  assert.equal(cancelled.length, 1);
  assert.equal(events.filter(x => x === 'RESET').length, 1);
});

test('an already disarmed transport can drain across a grace check without a second cancellation', async () => {
  const { gate, events, cancelled } = queue();
  let detach!: () => void, finish!: (n: number) => void;
  const close = gate.subscribe(movie, () => {}, (_, register) => new Promise(resolve => {
    detach = register!(() => { throw Error('detached stage'); });
    finish = resolve;
  }));
  close();
  detach(); detach();
  await settle();
  assert.equal(events.filter(x => x === 'DISARM').length, 1);
  assert.equal(cancelled.length, 0);
  finish(1);
  await settle();
  assert.equal(events[events.length - 1], 'FINISH');
});

test('registering after the last viewer leaves discards the old task before any new join', async () => {
  const { gate, events } = queue();
  let attach!: RegisterCancellation, finish!: (n: number) => void;
  const close = gate.subscribe(movie, () => {}, (_, register) => new Promise(resolve => {
    attach = register!;
    finish = resolve;
  }));
  close();
  let stops = 0;
  attach(() => { stops++; });
  assert.equal(stops, 1);
  assert.equal(gate.joinRunning!(movie, () => {}), undefined);
  assert.equal(events.filter(x => x === 'RESET').length, 1);
  finish(7);
  await settle();
});

test('clear retires holds and a late detach cannot transition the discarded machine', async () => {
  const { gate, epoch, events } = queue();
  const release = gate.hold!(movie);
  let detach!: () => void;
  gate.subscribe(movie, () => {}, (_, register) => new Promise(resolve => {
    detach = register!(() => resolve(1));
  }));
  epoch.advance();
  gate.clear();
  detach();
  await settle();
  assert.ok(!events.includes('DISARM'));
  let stopped = 0;
  const close = gate.subscribe(movie, () => {}, (_, register) => new Promise(resolve => {
    register!(() => { stopped++; resolve(4); });
  }));
  close();
  await settle();
  assert.equal(stopped, 1);
  release();
});

test('a refused request has one terminal reset and only an active subscriber sees failure', async () => {
  for (const mode of ['open', 'closed', 'reset']) {
    const { gate, epoch, events } = queue(true);
    let failed = 0;
    const close = gate.subscribe(movie, () => {}, async () => 1, undefined, () => { failed++; });
    if (mode === 'closed') close();
    if (mode === 'reset') { epoch.advance(); gate.clear(); }
    await settle();
    assert.equal(failed, mode === 'open' ? 1 : 0);
    assert.ok(events.includes('RESET'));
    assert.equal(events.filter(x => x === 'RESET').length, 1);
  }
});

test('a late registration after reset cannot reset its successor or notify a discarded lease twice', async () => {
  const { gate, events, epoch } = queue();
  let attach!: RegisterCancellation, finish!: (n: number) => void;
  gate.subscribe(movie, () => {}, (_, register) => new Promise(resolve => {
    attach = register!;
    finish = resolve;
  }));
  epoch.advance();
  gate.clear();
  let stopped = 0;
  attach(() => { stopped++; });
  assert.equal(stopped, 1);
  assert.equal(events.filter(x => x === 'RESET').length, 1);
  finish(1);
  await settle();
});

test('a preempted attempt is interrupted once when its original viewer leaves while yielding', async () => {
  const { gate, cancelled } = queue();
  let interrupted = 0, finish!: (n: number) => void, other!: (n: number) => void;
  const close = gate.subscribe(movie, () => {}, (_, register) => new Promise(resolve => {
    finish = resolve;
    register!(() => { interrupted++; });
  }), () => 'background');
  gate.subscribe(key('movie', 2), () => {}, () => new Promise(resolve => { other = resolve; }));
  gate.subscribe(key('movie', 3), () => {}, async () => 3, () => 'detail');
  await settle();
  assert.equal(interrupted, 1);
  close();
  await settle();
  assert.equal(cancelled.length, 0);
  assert.equal(interrupted, 1);
  finish(1);
  other(2);
  await settle();
});

test('twice disposing a live subscriber schedules one departure', async () => {
  const { gate, events } = queue();
  let finish!: (n: number) => void;
  const close = gate.subscribe(movie, () => {}, () => new Promise(resolve => { finish = resolve; }));
  close();
  close();
  assert.equal(events.filter(event => event === 'LEAVE').length, 1);
  finish(1);
  await settle();
});

test('a queued job rejected before dispatch returns a typed cancellation to its provider', async () => {
  const failures: string[] = [];
  const requests = engine.requests<Attempt, number>();
  const gate = createRefreshQueue<number>(createCacheEpoch(), { report() {} }, {
    ...requests,
    run(key, work) {
      return requests.run(key, stop => work(stop).catch((error: unknown) => {
        if (error instanceof Error) failures.push(error.message);
        throw error;
      }));
    },
  }, flows(machine).createJob, () => ({ add: () => new Promise<void>(() => {}) }));
  const close = gate.subscribe(movie, () => {}, async () => 1);
  close();
  await settle();
  assert.deepEqual(failures, ['cancelled']);
});

test('a provider that loses its coalesced entry cannot start a second owner or release the active slot', async () => {
  const refusals: string[] = [];
  const starts: number[] = [];
  const gate = createRefreshQueue<number>(createCacheEpoch(), { report() {} }, {
    async run(_attempt, work) {
      try { return await work(() => {}); }
      catch (error) {
        if (error instanceof Error) refusals.push(error.message);
        throw error;
      }
    },
    cancel() {}, clear() {}, pending: () => 0,
  }, flows(machine).createJob, dispatch);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const start = (id: number) => gate.subscribe(key('movie', id), () => {}, async () => {
    starts.push(id);
    await waiting;
    return id;
  });
  start(1);
  start(2);
  assert.ok(gate.joinRunning!(movie, () => {}));
  start(1);
  await settle();
  start(3);
  await settle();
  assert.deepEqual(refusals, ['failed', 'failed']);
  assert.deepEqual(starts, [1, 2]);
  release();
  await settle();
  assert.deepEqual(starts, [1, 2, 3]);
});

test('closing a completed subscriber does not review a new owner created in its listener', async () => {
  const { gate, events } = queue();
  let resolve!: (value: number) => void;
  gate.subscribe(movie, () => {
    const leave = gate.subscribe(movie, () => {}, () => new Promise(ok => { resolve = ok; }));
    leave();
  }, async () => 1);
  await settle();
  assert.equal(events.filter(x => x === 'LEAVE').length, 1);
  resolve(2);
  await settle();
});

test('an outstanding grace callback cannot inspect an owner retired by reset', async () => {
  const epoch = createCacheEpoch();
  let stopped = false, staleReads = 0, finish!: (n: number) => void;
  const gate = createRefreshQueue<number>(epoch, { report() {} }, engine.requests(), () => {
    const job = flows(machine).createJob();
    return {
      state() { if (stopped) staleReads++; return job.state(); },
      send(event) { job.send(event); },
      stop() { stopped = true; job.stop(); },
    };
  }, dispatch);
  const leave = gate.subscribe(movie, () => {}, (_, register) => new Promise(resolve => {
    register!(() => {});
    finish = resolve;
  }));
  leave();
  epoch.advance();
  gate.clear();
  assert.ok(stopped);
  await settle();
  assert.equal(staleReads, 0);
  finish(1);
  await settle();
});
