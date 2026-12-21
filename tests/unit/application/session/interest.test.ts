import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInterest } from '../../../../src/application/session/interest';

test('a step added after cancellation stops at once', () => {
  const interest = createInterest();
  interest.cancel();
  let stopped = 0;
  interest.add(() => { stopped++; });
  assert.equal(stopped, 1);
});

test('cancelling stops every added step once', () => {
  const interest = createInterest();
  let stopped = 0;
  interest.add(() => { stopped++; });
  interest.add(() => { stopped++; });
  interest.cancel();
  interest.cancel();
  assert.deepEqual([stopped, interest.active], [2, false]);
});

test('a step can finish before disposal without a second release during re-entry', () => {
  const interest = createInterest();
  let stopped = 0;
  const release = interest.add(() => { stopped++; interest.cancel(); });
  release();
  release();
  assert.equal(stopped, 1);
  assert.equal(interest.active, false);
});
