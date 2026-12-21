import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instrumentationIdentity } from '../../../scripts/coverage/identity';

test('coverage fails closed if Istanbul no longer embeds a usable source identity', () => {
  const identity = 'af'.repeat(20);
  assert.equal(instrumentationIdentity('var hash = "' + identity + '";', 'index.ts'), identity);
  for (const code of ['', 'var hash = "abcd";', 'var other = "' + identity + '";']) {
    assert.throws(() => instrumentationIdentity(code, 'index.ts'), /Missing Istanbul identity for index.ts/);
  }
});
