import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPersistenceOrder } from '../../../../src/application/session/persistence_order';
import { titleId } from '../../../fixtures/builders/media';
import { settle } from '../../../fixtures/fakes/manual_scheduler';

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { open, opened };
}

test('a read waits for pending writes of its title but not of another title', async () => {
  const order = createPersistenceOrder();
  const write = gate();
  const events: string[] = [];
  void order.write(titleId('1'), () => write.opened.then(() => { events.push('write a'); }));
  void order.readable(titleId('2')).then(() => events.push('read b'));
  void order.readable(titleId('1')).then(() => events.push('read a'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['read b']);
  write.open();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['read b', 'write a', 'read a']);
});

test('a reset runs after earlier writes, later reads wait for it, and a failure blocks nothing', async () => {
  const order = createPersistenceOrder();
  const events: string[] = [];
  const failed = order.write(titleId('1'), async () => { events.push('write a'); throw new Error('aborted'); });
  const reset = order.reset(async () => { events.push('reset'); });
  void order.readable(titleId('1')).then(() => events.push('read a'));
  await assert.rejects(failed);
  await reset;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['write a', 'reset', 'read a']);
});

test('two writes of one title run one after another', async () => {
  const order = createPersistenceOrder();
  const events: string[] = [];
  const first = gate();
  void order.write(titleId('1'), async () => { events.push('1 start'); await first.opened; events.push('1 end'); });
  void order.write(titleId('1'), async () => { events.push('2 start'); });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['1 start']);
  first.open();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['1 start', '1 end', '2 start']);
});

test('a read after a reset waits for the reset even while a write of that title is pending', async () => {
  const order = createPersistenceOrder();
  const write = gate();
  const reset = gate();
  const events: string[] = [];
  const tick = () => new Promise(resolve => setImmediate(resolve));
  void order.write(titleId('1'), async () => { await write.opened; events.push('write'); });
  void order.reset(async () => { await reset.opened; events.push('reset'); });
  void order.readable(titleId('1')).then(() => events.push('read'));
  write.open(); await tick(); await tick();
  assert.deepEqual(events, ['write']);
  reset.open(); await tick(); await tick();
  assert.deepEqual(events, ['write', 'reset', 'read']);
});

test('a finished write does not hide a newer pending write of the same title', async () => {
  const order = createPersistenceOrder();
  const first = gate();
  const second = gate();
  const events: string[] = [];
  const tick = () => new Promise(resolve => setImmediate(resolve));
  void order.write(titleId('1'), async () => { await first.opened; events.push('w1'); });
  void order.write(titleId('1'), async () => { await second.opened; events.push('w2'); });
  first.open(); await tick(); await tick();
  void order.readable(titleId('1')).then(() => events.push('read'));
  await tick(); await tick();
  assert.deepEqual(events, ['w1']);
  second.open(); await tick(); await tick();
  assert.deepEqual(events, ['w1', 'w2', 'read']);
});

test('a failed write does not make later reads of its title fail', async () => {
  const order = createPersistenceOrder();
  const id = titleId('1');
  await order.write(id, async () => { throw new Error('disk'); }).catch(() => {});
  await settle(2);
  await assert.doesNotReject(order.readable(id));
});
