import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCacheEpoch } from '../../../../src/application/session/cache_epoch';

test('a ticket stays valid until the next reset only', () => {
  const epoch = createCacheEpoch();
  const before = epoch.ticket();
  assert.equal(before.valid(), true);
  epoch.advance();
  const after = epoch.ticket();
  assert.deepEqual([before.valid(), after.valid()], [false, true]);
});
