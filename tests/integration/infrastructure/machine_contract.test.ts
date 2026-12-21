import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Machine } from '../../../src/application/ports/system/lifecycle';
import { flows } from '../../../src/application/session/flows';
import { engine } from '../../../src/infrastructure/system/machine';

test('views have independent delays and ignore a response after disposal', () => {
  const { createView } = flows(engine);
  const a: Machine = createView(),
    b = createView();
  a.send('DELAY');
  b.send('LOCAL');
  a.send('JOIN');
  assert.equal(a.state(), 'delay');
  a.send('TIMER');
  a.send('JOIN');
  a.send('CLOSE');
  a.send('RESULT');
  assert.equal(a.state(), 'disposed');
  assert.equal(b.state(), 'local');
  b.send('CLOSE');
  a.stop();
  b.stop();
});
test('a shared job may rejoin while draining and survives an invalid abort', () => {
  const job = flows(engine).createJob();
  job.send('START');
  job.send('LEAVE');
  job.send('ABORT');
  assert.equal(job.state(), 'draining');
  job.send('RETURN');
  job.send('ARM');
  job.send('LEAVE');
  assert.equal(job.state(), 'grace');
  job.send('RETURN');
  job.send('FINISH');
  job.send('RESET');
  assert.equal(job.state(), 'done');
  job.stop();
});

test('stopping a machine freezes its state against later host events', () => {
  const view = flows(engine).createView();
  view.send('DELAY');
  view.stop();
  view.send('TIMER');
  assert.equal(view.state(), 'delay');
});
