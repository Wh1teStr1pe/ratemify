import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RatingsSourceError } from '../../../../src/application/ports/external/ratings_source';
import { automaticTransport } from '../../../../src/infrastructure/external/cub/automatic_transport';
import { nativeTransport } from '../../../../src/infrastructure/external/cub/cub_request';
import { fetchTransport } from '../../../../src/infrastructure/external/cub/fetch_transport';
import { DirectUnavailable } from '../../../../src/infrastructure/external/cub/cub_transport';
import { Throttled } from '../../../../src/infrastructure/external/cub/retry_after';
import { sourcePause } from '../../../../src/infrastructure/external/cub/source_pause';
import { settle } from '../../../fixtures/fakes/manual_scheduler';

interface Timeline {
  advance(ms: number): Promise<void>;
  delays(): number[];
}

// Hold the wall clock and timers together. No transport performs real I/O.
async function timeline(run: (time: Timeline) => Promise<void>) {
  const saved = { setTimeout, clearTimeout };
  const now = Date.now, random = Math.random;
  const monotonic = Object.getOwnPropertyDescriptor(performance, 'now');
  let time = 1000000, id = 0;
  const timers = new Map<number, { due: number; fire: () => void }>();
  try {
    Date.now = () => time;
    Object.defineProperty(performance, 'now', { value: Date.now, configurable: true });
    Math.random = () => 0.5;
    Object.assign(globalThis, {
      setTimeout(fire: () => void, ms: number) { timers.set(++id, { due: time + ms, fire }); return id; },
      clearTimeout(key: number) { timers.delete(key); },
    });
    await run({
      delays: () => [...timers.values()].map(item => item.due - time),
      async advance(ms) {
        time += ms;
        for (const [key, timer] of [...timers]) {
          if (timer.due <= time && timers.delete(key)) timer.fire();
        }
        await settle();
      },
    });
    assert.equal(timers.size, 0, 'all timers released');
  } finally {
    Object.assign(globalThis, saved);
    Math.random = random;
    Date.now = now;
    if (monotonic) Object.defineProperty(performance, 'now', monotonic);
    else Reflect.deleteProperty(performance, 'now');
  }
}

test('backoff doubles with jitter, caps at a minute and restarts after a successful probe', () =>
  timeline(async clock => {
    let pauses = 0, probes = 0;
    const run = sourcePause(() => { pauses++; }, () => { probes++; });
    const limit = async () => { throw new Throttled(undefined); };
    await assert.rejects(run(limit), { kind: 'rate_limited' });
    for (const wait of [4500, 9000, 18000, 36000, 54000, 54000]) {
      const next = assert.rejects(run(limit), { kind: 'rate_limited' });
      assert.deepEqual(clock.delays(), [wait]);
      await clock.advance(wait);
      await next;
    }
    const recovered = run(async () => 'ok');
    assert.deepEqual(clock.delays(), [54000]);
    await clock.advance(54000);
    assert.equal(await recovered, 'ok');
    assert.deepEqual([pauses, probes], [7, 7]);
    await assert.rejects(run(limit), { kind: 'rate_limited' });
    const retry = run(async () => 'retry');
    assert.deepEqual(clock.delays(), [4500]);
    await clock.advance(4500);
    await retry;
  }));

test('one probe gates queued titles and a cancelled follower leaves no timer or subscription', () =>
  timeline(async clock => {
    const events: string[] = [];
    const run = sourcePause(() => events.push('pause'), () => events.push('probe'));
    await assert.rejects(run(async () => { throw new Throttled(0); }), { kind: 'rate_limited' });
    let finish!: () => void, stop!: () => void, registrations = 0;
    const first = run(() => new Promise<void>(resolve => { events.push('first'); finish = resolve; }));
    const second = run(async () => events.push('second'));
    const last = run(async () => events.push('last'), cancel => {
      registrations++;
      stop = cancel;
      return () => { registrations--; };
    });
    assert.deepEqual(clock.delays(), [1000]);
    await clock.advance(999);
    assert.deepEqual(events, ['pause']);
    await clock.advance(1);
    assert.deepEqual(events, ['pause', 'probe', 'first']);
    assert.equal(registrations, 1);
    stop();
    await assert.rejects(last, { kind: 'cancelled' });
    assert.equal(registrations, 0);
    finish();
    await Promise.all([first, second]);
    assert.deepEqual(events, ['pause', 'probe', 'first', 'second']);
  }));

test('a failed source probe waits five seconds but a cancelled probe can be replaced immediately', () =>
  timeline(async clock => {
    let probes = 0;
    const run = sourcePause(() => {}, () => { probes++; });
    await assert.rejects(run(async () => { throw new Throttled(3200); }), { kind: 'rate_limited' });
    await clock.advance(3200);
    await assert.rejects(run(async () => { throw new RatingsSourceError('transport'); }), { kind: 'transport' });
    const cancelled = assert.rejects(run(async () => { throw new RatingsSourceError('cancelled'); }), { kind: 'cancelled' });
    assert.deepEqual(clock.delays(), [5000]);
    await clock.advance(5000);
    await cancelled;
    assert.equal(await run(async () => 'recovered'), 'recovered');
    assert.equal(probes, 3);
  }));

test('a newer limit cannot be shortened by an older probe failing or succeeding', async () => {
  for (const success of [true, false]) await timeline(async clock => {
    const run = sourcePause(() => {}, () => {});
    let reject!: (error: Error) => void, finish!: () => void;
    const late = assert.rejects(run(() => new Promise((_, no) => { reject = no; })), { kind: 'rate_limited' });
    await assert.rejects(run(async () => { throw new Throttled(1000); }), { kind: 'rate_limited' });
    await clock.advance(1000);
    const probe = run(() => new Promise<void>((ok, fail) => {
      finish = () => success ? ok() : fail(new RatingsSourceError('transport'));
    }));
    reject(new Throttled(9000));
    await late;
    finish();
    if (success) await probe;
    else await assert.rejects(probe, { kind: 'transport' });
    const next = run(async () => 'done');
    assert.deepEqual(clock.delays(), [9000]);
    await clock.advance(9000);
    await next;
  });
});

test('the route circuit probes once per cooldown, caps at five minutes and resets after success', () =>
  timeline(async clock => {
    const events: string[] = [];
    let available = false;
    const request = automaticTransport({
      direct: async () => { if (!available) throw new DirectUnavailable(); return 'direct'; },
      native: async () => 'native', useHost: () => false,
      fallback: () => events.push('fallback'), attempt: route => events.push(route), probe: kind => events.push(kind),
    });
    assert.equal(await request('offline'), 'native');
    assert.deepEqual(events.splice(0), ['direct', 'fallback', 'native']);
    for (const delay of [30000, 60000, 120000, 240000, 300000]) {
      await clock.advance(delay - 1);
      assert.equal(await request('early'), 'native');
      await clock.advance(1);
      assert.equal(await request('test'), 'native');
      assert.deepEqual(events.splice(0), ['native', 'route', 'direct', 'fallback', 'native']);
    }
    available = true;
    await clock.advance(300000);
    assert.deepEqual(await Promise.all([request('test'), request('concurrent')]), ['direct', 'native']);
    assert.equal(await request('online'), 'direct');
    assert.deepEqual(events.splice(0), ['route', 'direct', 'native', 'direct']);
    available = false;
    await request('offline again');
    available = true;
    await clock.advance(30000);
    assert.equal(await request('next'), 'direct');
  }));

test('a limited live title retries only once and reports each physical attempt', () =>
  timeline(async clock => {
    const events: string[] = [];
    let registrations = 0;
    const request = automaticTransport({
      direct: undefined, useHost: () => true, fallback() {},
      native: async () => { throw new Throttled(2000); },
      attempt: route => events.push(route), rateLimited: () => events.push('limited'), probe: kind => events.push(kind),
    });
    const retry = assert.rejects(request('title', () => { registrations++; return () => { registrations--; }; }),
      { kind: 'rate_limited' });
    await settle();
    assert.deepEqual(clock.delays(), [2000]);
    assert.equal(registrations, 1);
    await clock.advance(2000);
    await retry;
    assert.deepEqual(events, ['native', 'limited', 'source', 'native', 'limited']);
    assert.equal(registrations, 0);
  }));

test('a refill wakes the oldest waiter and cancellation releases its successor', () =>
  timeline(async clock => {
    const run = sourcePause(() => {}, () => {});
    const starts: number[] = [];
    for (let i = 0; i < 12; i++) await run(async () => {});
    let stop!: () => void;
    const first = run(async () => starts.push(1), cancel => { stop = cancel; return () => {}; });
    const second = run(async () => starts.push(2));
    const third = run(async () => starts.push(3));
    assert.deepEqual(clock.delays(), [20]);
    stop();
    await assert.rejects(first, { kind: 'cancelled' });
    await settle();
    assert.deepEqual(clock.delays(), [20]);
    await clock.advance(20);
    assert.deepEqual(starts, [2]);
    await clock.advance(20);
    await Promise.all([second, third]);
    assert.deepEqual(starts, [2, 3]);
  }));

test('long pauses split at the timer ceiling without admitting a probe early', () =>
  timeline(async clock => {
    const run = sourcePause(() => {}, () => {});
    await assert.rejects(run(async () => { throw new Throttled(2147483650); }), { kind: 'rate_limited' });
    const queued = run(async () => 'ready');
    assert.deepEqual(clock.delays(), [2147483647]);
    await clock.advance(2147483647);
    assert.deepEqual(clock.delays(), [3]);
    await clock.advance(3);
    assert.equal(await queued, 'ready');
  }));

test('a direct timeout aborts once and a retained cancel callback cannot abort a completed lookup', () =>
  timeline(async clock => {
    let calls = 0, detached = 0;
    const run = fetchTransport({ Request, AbortController: class extends AbortController {
      override abort() { calls++; super.abort(); }
    }, fetch: async url => url === 'done' ? Response.json({ id: 2 }) : new Promise<Response>(() => {}) })!;
    let stop!: () => void;
    assert.deepEqual(await run('done', cancel => { stop = cancel; return () => { detached++; }; }), { id: 2 });
    assert.deepEqual(clock.delays(), []);
    stop();
    assert.deepEqual([calls, detached], [0, 1]);
    const pending = assert.rejects(run('stalled', cancel => { stop = cancel; return () => { detached++; }; }), { kind: 'timeout' });
    assert.deepEqual(clock.delays(), [6000]);
    await clock.advance(6000);
    await pending;
    stop();
    assert.deepEqual([calls, detached], [1, 2]);
  }));

test('a native fallback has no remaining budget at the exact direct deadline', () =>
  timeline(async clock => {
    let hosts = 0;
    const request = automaticTransport({ direct: async () => { await clock.advance(6000); throw new DirectUnavailable(); },
      native: async () => { hosts++; }, useHost: () => false, fallback() {} });
    await assert.rejects(request('fixture'), { kind: 'timeout' });
    assert.equal(hosts, 0);
  }));

test('both recovery probes work without an optional diagnostics callback', () =>
  timeline(async clock => {
    let calls = 0;
    const run = automaticTransport({
      direct: async () => {
        if (++calls === 1) throw new DirectUnavailable();
        if (calls === 2) throw new Throttled(1000);
        return 'online';
      },
      native: async () => 'host', useHost: () => false, fallback() {},
    });
    assert.equal(await run('offline'), 'host');
    await clock.advance(30000);
    await assert.rejects(run('retry'), { kind: 'rate_limited' });
    await clock.advance(1000);
    assert.equal(await run('probe'), 'online');
  }));

test('a late direct success cannot close a circuit opened by a sibling', async () => {
  let finish!: () => void;
  const run = automaticTransport({
    direct: async url => {
      if (url === 'offline') throw new DirectUnavailable();
      if (url === 'pending') await new Promise<void>(resolve => { finish = resolve; });
      return 'direct';
    },
    native: async () => 'host', useHost: () => false, fallback() {},
  });
  const pending = run('pending');
  assert.equal(await run('offline'), 'host');
  finish();
  assert.equal(await pending, 'direct');
  assert.equal(await run('later'), 'host');
});

test('a token is required even on the exact cooldown boundary', () =>
  timeline(async clock => {
    const run = sourcePause(() => {}, () => {});
    await assert.rejects(run(async () => { throw new Throttled(1000); }), { kind: 'rate_limited' });
    await clock.advance(1000);
    for (let index = 0; index < 12; index++) await run(async () => {});
    const next = run(async () => 'ready');
    assert.deepEqual(clock.delays(), [20]);
    await clock.advance(20);
    assert.equal(await next, 'ready');
  }));

test('an old success cannot admit another title while the source probe is running', () =>
  timeline(async clock => {
    const starts: string[] = [];
    const run = sourcePause(() => {}, () => starts.push('probe'));
    let finishOld!: () => void, finishProbe!: () => void;
    const old = run(() => new Promise<void>(resolve => { finishOld = resolve; }));
    await assert.rejects(run(async () => { throw new Throttled(1000); }), { kind: 'rate_limited' });
    await clock.advance(1000);
    const probe = run(() => new Promise<void>(resolve => { finishProbe = resolve; }));
    finishOld();
    await old;
    const queued = run(async () => starts.push('queued'));
    assert.deepEqual(starts, ['probe']);
    finishProbe();
    await Promise.all([probe, queued]);
    assert.deepEqual(starts, ['probe', 'queued']);
  }));

test('a late direct response after a clock jump cannot release another route probe', () =>
  timeline(async clock => {
    let finishOld!: () => void, finishProbe!: () => void;
    const request = automaticTransport({
      direct: async url => {
        if (url === 'offline') throw new DirectUnavailable();
        if (url === 'old') await new Promise<void>(resolve => { finishOld = resolve; });
        if (url === 'probe') await new Promise<void>(resolve => { finishProbe = resolve; });
        return 'direct';
      },
      native: async () => 'host', useHost: () => false, fallback() {},
    });
    const old = request('old');
    assert.equal(await request('offline'), 'host');
    await clock.advance(30000);
    const probe = request('probe');
    finishOld();
    await old;
    assert.equal(await request('sibling'), 'host');
    finishProbe();
    assert.equal(await probe, 'direct');
    assert.equal(await request('online'), 'direct');
  }));

test('controller construction failure cannot register ownership or arm a stale timeout', () =>
  timeline(async clock => {
    let subscriptions = 0;
    const run = fetchTransport({ Request, fetch, AbortController: class extends AbortController {
      constructor() { super(); throw Error('unavailable'); }
    } })!;
    await assert.rejects(run('title', () => { subscriptions++; return () => {}; }), DirectUnavailable);
    assert.equal(subscriptions, 0);
    assert.deepEqual(clock.delays(), []);
  }));

test('a failed direct request releases its timer and detaches before returning the failure', () =>
  timeline(async clock => {
    let detached = 0;
    const run = fetchTransport({ Request, AbortController, fetch: async () => { throw Error('offline'); } })!;
    await assert.rejects(run('title', () => () => { detached++; }), DirectUnavailable);
    assert.deepEqual([detached, clock.delays()], [1, []]);
  }));

test('reentrant cancellation during timer cleanup cannot undo an admitted probe', () =>
  timeline(async clock => {
    const run = sourcePause(() => {}, () => {});
    await assert.rejects(run(async () => { throw new Throttled(1000); }), { kind: 'rate_limited' });
    // The host can synchronously signal its final cancellation on unsubscribe.
    const queued = run(async () => 'ready', cancel => () => cancel());
    const outcome = queued.catch((error: unknown) => error);
    await clock.advance(1000);
    assert.equal(await outcome, 'ready');
  }));

test('cancelling the last queued title leaves a pending native handoff subscribed', () =>
  timeline(async clock => {
    const run = sourcePause(() => {}, () => {});
    for (let i = 0; i < 11; i++) await run(async () => {});
    let detached = 0, stop!: () => void;
    const pending = run(handoff => handoff(async () => 'native'), () => () => { detached++; });
    await settle();
    const queued = run(async () => 'unexpected', cancel => { stop = cancel; return () => {}; });
    stop();
    await assert.rejects(queued, { kind: 'cancelled' });
    await settle();
    assert.equal(detached, 0);
    assert.deepEqual(clock.delays(), [20]);
    await clock.advance(20);
    assert.equal(await pending, 'native');
    assert.equal(detached, 1);
  }));

test('native timeouts settle once whether cleanup is absent, throws or rejects', () =>
  timeline(async clock => {
    const attempts: string[] = [];
    const cleanups = [
      {},
      { clear() { attempts.push('throw'); throw Error('detached'); } },
      { async clear() { attempts.push('reject'); throw Error('offline'); } },
    ];
    for (const cleanup of cleanups) {
      const request = nativeTransport(() => ({ native() {}, ...cleanup }));
      const timedOut = assert.rejects(request('title', undefined, 80), { kind: 'timeout' });
      await clock.advance(80);
      await timedOut;
    }
    assert.deepEqual(attempts, ['throw', 'reject']);
  }));
