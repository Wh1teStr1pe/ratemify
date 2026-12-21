import { RequestError } from '../../../src/application/ports/system/query_engine';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Clock } from '../../../src/application/ports/system/clock';
import type { Diagnostics } from '../../../src/application/ports/system/diagnostics';
import type { Scheduler } from '../../../src/application/ports/system/scheduler';
import { browserScheduler } from '../../../src/infrastructure/system/browser_scheduler';
import { consoleDiagnostics } from '../../../src/infrastructure/system/console_diagnostics';
import { systemClock } from '../../../src/infrastructure/system/system_clock';
import { manualScheduler } from '../../fixtures/fakes/manual_scheduler';
import type { Channel } from '../../../src/application/ports/system/channel';
import { signalChannel } from '../../../src/infrastructure/system/signal_channel';

const schedulers: Record<string, () => { scheduler: Scheduler; elapse: (ms: number) => Promise<void> }> = {
  browser: () => ({ scheduler: browserScheduler, elapse: ms => new Promise(resolve => setTimeout(resolve, ms + 5)) }),
  'test fake': () => {
    const timers = manualScheduler();
    return { scheduler: timers.scheduler, elapse: async ms => { timers.advance(ms); } };
  },
};

for (const [name, create] of Object.entries(schedulers)) {
  test(name + ' scheduler runs work once after its delay unless cancelled', async () => {
    const { scheduler, elapse } = create();
    const runs: string[] = [];
    scheduler.after(10, () => runs.push('kept'));
    const cancel = scheduler.after(10, () => runs.push('cancelled'));
    cancel();
    await elapse(1);
    assert.deepEqual(runs, []);
    await elapse(9);
    await elapse(10);
    assert.deepEqual(runs, ['kept']);
  });
}

test('the system clock reads the current time and console diagnostics write one debug line', () => {
  const before = Date.now();
  const clock: Clock = systemClock;
  const now = clock.now();
  assert.ok(now >= before && now <= Date.now());
  const lines: unknown[] = [];
  const original = console.debug;
  console.debug = (...args: unknown[]) => { lines.push(args.join(' ')); };
  const diagnostics: Diagnostics = consoleDiagnostics;
  try { diagnostics.report({ code: 'ratings_storage.timeout', detail: 'tx' }); diagnostics.report({ code: 'ratings_lookup.failed' }); }
  finally { console.debug = original; }
  assert.deepEqual(lines, ['[Ratemify] ratings_storage.timeout: tx', '[Ratemify] ratings_lookup.failed']);
});


test('signals notify current observers only, including identical successive events', () => {
  const channel: Channel<number> = signalChannel();
  const values: number[] = [];
  channel.send(1);
  const stop = channel.listen(n => values.push(n));
  channel.send(2);
  channel.send(2);
  stop(); stop();
  channel.send(3);
  assert.deepEqual(values, [2, 2]);
});

test('a broken debug console cannot throw into recovery or cancellation', () => {
  const original = console.debug;
  console.debug = () => { throw new Error('host logging unavailable'); };
  try { consoleDiagnostics.report({ code: 'ratings_lookup.failed' }); }
  finally { console.debug = original; }
});

test('the browser scheduler reports a typed refusal when a host timer cannot start', () => {
  const schedule = globalThis.setTimeout;
  let error: unknown;
  try {
    Object.defineProperty(globalThis, 'setTimeout', { configurable: true, writable: true, value: () => { throw Error('host'); } });
    browserScheduler.after(1, () => {});
  } catch (reason) { error = reason; }
  finally { globalThis.setTimeout = schedule; }
  assert.ok(error instanceof RequestError && error.code() === 'request.failed');
});

import { sessionDiagnostics } from '../../../src/infrastructure/system/session_diagnostics';

test('diagnostics ignore invalid samples and leave an existing host reader intact', () => {
  const target = { lampaPosterRatingsMetrics: () => 'original' };
  const existing = sessionDiagnostics(consoleDiagnostics, target);
  existing.measure?.('failures', NaN);
  assert.equal(target.lampaPosterRatingsMetrics(), 'original');
  const fresh = {} as { lampaPosterRatingsMetrics(): unknown };
  sessionDiagnostics(consoleDiagnostics, fresh).measure?.('queueMs', Infinity);
  assert.deepEqual(fresh.lampaPosterRatingsMetrics(), {});
  assert.equal(Reflect.get(fresh, 'ratemifyMetrics'), Reflect.get(fresh, 'lampaPosterRatingsMetrics'));
  const external = { ratemifyMetrics: () => 'original' };
  sessionDiagnostics(consoleDiagnostics, external);
  assert.equal(external.ratemifyMetrics(), 'original');
});

test('stopping a subscriber during a grouped delivery discards its pending messages', () => {
  const a = signalChannel<number>(), b = signalChannel<number>();
  const seen: number[] = [];
  const stop = b.listen(value => { seen.push(value); stop(); });
  const release = a.listen(() => { b.send(1); b.send(2); });
  a.send(1);
  b.send(3);
  assert.deepEqual(seen, [1]);
  release();
});

test('each session exposes immutable cumulative counters and forwards one log per event', () => {
  const sink: string[] = [];
  const target = {} as { lampaPosterRatingsMetrics(): unknown };
  const d = sessionDiagnostics({ report: event => sink.push(event.code) }, target);
  d.measure?.('queueMs', 3);
  const first = target.lampaPosterRatingsMetrics();
  d.measure?.('queueMs', -1);
  d.measure?.('queueMs', 2);
  d.report({ code: 'ratings_source.native_fallback' });
  assert.deepEqual(target.lampaPosterRatingsMetrics(), { queueMs: 5, fallbacks: 1 });
  d.report({ code: 'ratings_lookup.failed' });
  assert.deepEqual(first, { queueMs: 3 });
  assert.ok(Object.isFrozen(first));
  assert.deepEqual(target.lampaPosterRatingsMetrics(), { queueMs: 5, fallbacks: 1, failures: 1 });
  assert.deepEqual(sink, ['ratings_source.native_fallback', 'ratings_lookup.failed']);
  assert.ok(Reflect.deleteProperty(target, 'lampaPosterRatingsMetrics'));
});

import { Signal } from '@preact/signals-core';

test('a stopped channel listener releases the underlying signal subscription', () => {
  const proto = Signal.prototype;
  const previous = Object.getOwnPropertyDescriptor(proto, 'subscribe');
  const original = Reflect.get(proto, 'subscribe');
  let active = 0;
  try {
    Signal.prototype.subscribe = function (this: Signal<unknown>, fn: (value: unknown) => void) {
      const dispose = original.call(this, fn);
      active++;
      return () => { active--; dispose(); };
    };
    const channel = signalChannel<number>();
    const stop = channel.listen(() => {});
    assert.equal(active, 1);
    stop();
    assert.equal(active, 0);
  } finally {
    if (previous) Object.defineProperty(proto, 'subscribe', previous);
    else Reflect.deleteProperty(proto, 'subscribe');
  }
});
