import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prefetchWindow } from '../../../src/application/use_cases/ratings/prefetch_window';
import { settle } from '../../fixtures/fakes/manual_scheduler';

test('after eight misses prefetch samples each fourth candidate and the tail, then resumes in order', () => {
  const events: string[] = [];
  const window = prefetchWindow(Array.from({ length: 19 }, (_, i) => i + 1),
    { report() {}, measure(metric) { events.push(metric); } }, id => id === 10);
  for (let id = 1; id <= 8; id++) {
    assert.equal(window.next(), id);
    window.feedback(false);
  }
  assert.deepEqual([window.next(), window.next(), window.next(), window.next()], [10, 13, 17, 19]);
  assert.equal(events.filter(x => x === 'backgroundSamples').length, 8);
  assert.equal(events.filter(x => x === 'prefetchProbes').length, 3);
  assert.equal(events.filter(x => x === 'deferred').length, 7);
  window.feedback(true);
  assert.deepEqual(Array.from({ length: 8 }, () => window.next()), [9, 11, 12, 14, 15, 16, 18, undefined]);
});

test('only useful feedback expands a fast window to four workers and subsequent completions stay bounded', async () => {
  for (const fast of [true, false]) {
    const window = prefetchWindow(Array.from({ length: 40 }, (_, i) => i + 1), { report() {} }, () => false);
    const pending: (() => void)[] = [];
    let open = true;
    const run = () => new Promise<void>(resolve => { pending.push(resolve); });
    window.start(run, () => open, fast);
    const width = fast ? 2 : 4;
    assert.equal(pending.length, width);
    window.feedback(false);
    pending.shift()!();
    await settle();
    assert.equal(pending.length, width);
    window.feedback(true);
    pending.shift()!();
    await settle();
    assert.equal(pending.length, 4);
    for (let index = 0; index < 5; index++) {
      pending.shift()!();
      await settle();
      assert.equal(pending.length, 4);
    }
    open = false;
    for (const resolve of pending.splice(0)) resolve();
    await settle();
    assert.equal(pending.length, 0);
  }
});
