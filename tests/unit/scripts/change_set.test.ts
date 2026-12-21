import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writes } from '../../../scripts/checks/change_set';

test('every change but a deletion leaves a file at its path', () => {
  assert.deepEqual(['A', 'M', 'R', 'C', 'T', 'D'].map(status => writes({ status, path: 'a.md' })), [true, true, true, true, true, false]);
});
