import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preloadScope } from '../../../src/application/session/preload_scope';
import { createCacheEpoch } from '../../../src/application/session/cache_epoch';
import { createPersistenceOrder } from '../../../src/application/session/persistence_order';
import { key, titleId } from '../../fixtures/builders/media';

const film = key('movie', 1);

test('the first useful latency belongs only to the most recent active list', () => {
  for (const [elapsed, fast] of [[-1, false], [0, true], [19, true], [20, false], [21, false]] as const) {
    let now = 100;
    const scope = preloadScope(createCacheEpoch(), { report() {} }, { now: () => now });
    const old = scope.open(new Set());
    now = 110;
    const current = scope.open(new Set());
    now += 20;
    current.warmed(film);
    now += 30;
    current.warmed(film);
    old.warmed(film);
    now = 110 + elapsed;
    assert.equal(scope.open(new Set()).fastNavigation, fast, 'elapsed ' + elapsed);
    scope.reset();
  }
});

test('reset forgets timing, stops pending work once and ignores closed batches and withdrawn callbacks', () => {
  let now = 100, pending = 0, withdrawn = 0;
  const scope = preloadScope(createCacheEpoch(), { report() {} }, { now: () => now });
  const a = scope.open(new Set([titleId(1)]));
  a.add(() => { pending++; });
  const remove = a.add(() => { withdrawn++; });
  remove();
  now += 12;
  a.warmed(film);
  scope.reset();
  assert.equal(a.active(), false);
  assert.equal(scope.covers(film), false);
  assert.deepEqual([pending, withdrawn], [1, 0]);
  now = 105;
  assert.equal(scope.open(new Set()).fastNavigation, false);
  a.close();
  assert.equal(pending, 1);
});

test('only an actual display consumes a warmed score, even without optional diagnostics', () => {
  const events: string[] = [];
  let checked = 0;
  const scope = preloadScope(createCacheEpoch(), { report() {}, measure(name) { events.push(name); } }, { now: () => 1 });
  const batch = scope.open(new Set());
  scope.displayed(film, () => { checked++; return 'visible'; });
  batch.warmed(film);
  scope.displayed(film, () => 'background');
  scope.displayed(film);
  scope.displayed(film, () => { checked++; return 'visible'; });
  assert.equal(checked, 0);
  assert.deepEqual(events, ['backgroundViewed']);
  scope.reset();
  const silent = preloadScope(createCacheEpoch(), { report() {} }, { now: () => 1 });
  silent.open(new Set()).warmed(film);
  silent.displayed(film);
  silent.reset();
});

test('a late sample from a closed list cannot tune the next navigation', () => {
  let now = 10;
  const scope = preloadScope(createCacheEpoch(), { report() {} }, { now: () => now });
  const closed = scope.open(new Set());
  closed.close();
  now = 25;
  closed.warmed(film);
  now = 11;
  assert.equal(scope.open(new Set()).fastNavigation, false);
});

test('after a write settles the key shares the idle read barrier again', async () => {
  const order = createPersistenceOrder();
  const idle = order.readable(titleId(2));
  for (const action of [async () => {}, async () => { throw Error('failed'); }]) {
    const writing = order.write(titleId(1), action);
    const barrier = order.readable(titleId(1));
    assert.notEqual(barrier, idle);
    await writing.catch(() => {});
    await barrier;
    assert.equal(order.readable(titleId(1)), idle);
  }
});

test('closing a retained batch drops its callback references before a late withdrawal', () => {
  const scope = preloadScope(createCacheEpoch(), { report() {} }, { now: () => 1 });
  const batch = scope.open(new Set());
  let stopped = 0;
  const forget = batch.add(() => { stopped++; });
  batch.close();
  assert.equal(stopped, 1);
  assert.equal(forget(), false, 'the closed batch must not still own the callback');
});
