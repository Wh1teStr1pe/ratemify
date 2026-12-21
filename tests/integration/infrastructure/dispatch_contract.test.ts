import { RequestError } from '../../../src/application/ports/system/query_engine';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from '../../../src/infrastructure/system/dispatch';
import type { Dispatch } from '../../../src/application/ports/system/dispatch';
import { settle } from '../../fixtures/fakes/manual_scheduler';

test('a slow native attempt keeps its slot while a second starts and a third waits', async () => {
  const pool: Dispatch = dispatch(2);
  const started: number[] = [];
  let finish!: () => void;
  const gate = new Promise<void>(ok => {
    finish = ok;
  });
  const first = pool.add(async () => {
    started.push(1);
    await gate;
  });
  await settle(1);
  const second = pool.add(async () => {
    started.push(2);
    await gate;
  });
  const third = pool.add(async () => {
    started.push(3);
  });
  await settle(2);
  assert.deepEqual(started, [1, 2]);
  finish();
  await Promise.all([first, second, third]);
  assert.deepEqual(started, [1, 2, 3]);
});
test('a failed attempt frees capacity and returns a typed error', async () => {
  const pool: Dispatch = dispatch(1);
  const a = pool.add(async () => {
    throw Error('offline');
  });
  const started: number[] = [];
  const b = pool.add(async () => {
    started.push(1);
  });
  await assert.rejects(
    a,
    (e: unknown) => e instanceof RequestError && e.code() === 'request.failed'
  );
  await b;
  assert.deepEqual(started, [1]);
});
