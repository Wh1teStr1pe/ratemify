import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdmission } from '../../../src/application/session/lookup_admission';
import { createLookupOrder, type LookupPriority } from '../../../src/application/session/lookup_priority';
import { createLookupHolds } from '../../../src/application/session/lookup_holds';
import { flows } from '../../../src/application/session/flows';
import { diagnosticFor } from '../../../src/application/session/diagnostic_events';
import { RatingsSourceError } from '../../../src/application/ports/external/ratings_source';
import { engine } from '../../../src/infrastructure/system/machine';
import { key, titleId } from '../../fixtures/builders/media';
import { settle } from '../../fixtures/fakes/manual_scheduler';

function fixture() {
  const events: string[] = [];
  const pulls: (() => Promise<void>)[] = [];
  const refuse: ((reason: Error) => void)[] = [];
  const stopped: number[] = [];
  const gate = createAdmission({ report(e) { events.push(e.code); }, measure(name) { events.push(name); } }, () => {
    const job = flows(engine).createJob();
    return { ...job, stop() { stopped.push(1); job.stop(); } };
  }, capacity => {
    assert.equal(capacity, 2);
    return { add(run) {
      return new Promise<void>((ok, fail) => {
        refuse.push(fail);
        pulls.push(async () => { await run(); ok(); });
      });
    } };
  });
  const reserve = (n: number, priority: LookupPriority = () => 'background') => gate.reserve(titleId(n), priority).task;
  return { gate, reserve, pulls, refuse, events, stopped };
}

test('the executor backlog is bounded and a refused old pull cannot discard another generation', async () => {
  const { reserve, gate, pulls, refuse, events } = fixture();
  const running = reserve(1);
  const completed = pulls[0]!();
  const stale = reserve(2);
  gate.discard(stale);
  const next = reserve(2);
  for (let i = 3; i <= 50; i++) reserve(i);
  assert.equal(pulls.length, 3);
  assert.ok(next.attempt.sequence > stale.attempt.sequence);
  refuse[1]!(Error('stale'));
  await settle();
  assert.equal(gate.current(titleId(2)), next);
  assert.equal(gate.current(titleId(1)), running);
  assert.equal(pulls.length, 3);
  assert.deepEqual(events, ['ratings_lookup.failed']);
  gate.finish(running);
  await completed;
  await settle();
  assert.equal(pulls.length, 4);
  gate.clear();
  await Promise.all([pulls[2]!(), pulls[3]!()]);
  assert.deepEqual(events, ['ratings_lookup.failed']);
});

test('returning subscribers restore the correct phase and finish releases each machine once', async () => {
  const { reserve, gate, pulls, events, stopped } = fixture();
  const task = reserve(1);
  const done = pulls[0]!();
  task.flow.send('LEAVE');
  assert.equal(task.flow.state(), 'draining');
  task.flow.send('ARM');
  assert.equal(task.flow.state(), 'grace');
  assert.equal(reserve(1), task);
  assert.equal(task.flow.state(), 'interruptible');
  task.flow.send('LEAVE');
  task.flow.send('DISARM');
  assert.equal(task.flow.state(), 'draining');
  reserve(1);
  assert.equal(task.flow.state(), 'working');
  assert.deepEqual(events, ['joined', 'joined']);
  gate.finish(task);
  await done;
  assert.equal(task.flow.state(), 'done');
  assert.equal(task.running, false);
  const cancelled = reserve(2);
  gate.discard(cancelled);
  assert.equal(cancelled.flow.state(), 'cancelled');
  assert.equal(cancelled.running, false);
  assert.equal(cancelled.discarded, true);
  assert.equal(cancelled.listeners.size, 0);
  gate.finish(cancelled);
  assert.equal(stopped.length, 2);
});

test('a detail can interrupt one eligible background request only at capacity', async () => {
  const { reserve, gate, pulls, events } = fixture();
  const exits: number[] = [];
  let visible = false;
  const first = reserve(1, () => visible ? 'visible' : 'background');
  const firstDone = pulls[0]!();
  first.interrupt = () => exits.push(1);
  first.flow.send('ARM');
  const second = reserve(2);
  const detail = reserve(3, () => 'detail');
  const prefer = (held = false) => gate.preferDetail(detail, id => held && id === first.id);
  prefer();
  assert.equal(exits.length, 0);
  detail.listeners.clear();
  const secondDone = pulls[1]!();
  detail.listeners.set({}, () => 'detail');
  prefer(true);
  visible = true;
  prefer();
  visible = false;
  first.yielded = true;
  prefer();
  first.yielded = false;
  first.flow.send('DISARM');
  prefer();
  assert.equal(exits.length, 0);
  first.flow.send('ARM');
  second.flow.send('ARM');
  second.interrupt = () => exits.push(2);
  prefer();
  prefer();
  assert.equal(first.yielded, true);
  assert.deepEqual(events, ['preempted']);
  assert.deepEqual(exits, [1]);
  gate.requeue(first);
  await firstDone;
  assert.equal(first.flow.state(), 'queued');
  assert.equal(first.interrupt, undefined);
  assert.equal(first.release, undefined);
  gate.finish(second);
  await secondDone;
  gate.clear();
});

test('holds notify once per group and a release before reset cannot unpin a later group', () => {
  const events: string[] = [];
  const holds = createLookupHolds(id => events.push(id));
  const movie = key('movie', 1);
  const old = holds.hold(movie);
  holds.clear();
  assert.equal(holds.has(titleId(1)), false);
  const a = holds.hold(movie), b = holds.hold(movie);
  old();
  a();
  a();
  assert.equal(holds.has(titleId(1)), true);
  assert.deepEqual(events, []);
  b();
  assert.equal(holds.has(titleId(1)), false);
  b();
  assert.deepEqual(events, ['movie:1']);
  assert.equal(holds.has(titleId(1)), false);
});

test('priority stops at a detail, allows six overtakes and resets the fairness budget', () => {
  const order = createLookupOrder();
  const item = (priority: LookupPriority) => ({ running: false, listeners: new Map([[{}, priority]]) });
  const first = item(() => 'background');
  const detail = item(() => 'detail');
  const later = item(() => { throw Error('unnecessary priority read'); });
  const jobs = [first, detail, later];
  for (let i = 0; i < 6; i++) assert.equal(order.next(jobs), detail);
  assert.equal(order.next(jobs), first);
  for (let i = 0; i < 6; i++) assert.equal(order.next(jobs), detail);
  assert.equal(order.next([]), undefined);
  assert.equal(order.next(jobs), first);
  for (let i = 0; i < 6; i++) assert.equal(order.next(jobs), detail);
  order.reset();
  assert.equal(order.next(jobs), detail);
});

test('a host failure does not expose a credential-bearing URL in diagnostics', () => {
  assert.deepEqual(diagnosticFor(new RatingsSourceError('transport', Error('private url')), 'fallback'),
    { code: 'ratings_source.transport' });
});

test('grace abort is terminal and requeue requests a new pull even without a spare', async () => {
  const job = flows(engine).createJob();
  for (const signal of ['START', 'ARM', 'LEAVE', 'ABORT'] as const) job.send(signal);
  assert.equal(job.state(), 'cancelled');
  const { reserve, gate, pulls } = fixture();
  const task = reserve(1);
  const done = pulls[0]!();
  task.flow.send('ARM');
  task.flow.send('YIELD');
  gate.requeue(task);
  assert.equal(pulls.length, 2);
  await done;
  gate.clear();
});

test('clearing admission resets the fairness budget for the next screen', async () => {
  const { gate, reserve, pulls } = fixture();
  const drain = async (id: number) => {
    const next = reserve(id, () => 'detail');
    const done = pulls.shift()!();
    assert.equal(next.running, true);
    gate.finish(next);
    await done;
    await settle();
  };
  reserve(1);
  for (let n = 2; n < 8; n++) await drain(n);
  gate.clear();
  reserve(8);
  await drain(9);
  gate.clear();
});
