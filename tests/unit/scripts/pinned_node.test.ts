import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeVersionMismatch } from '../../../scripts/checks/node/pinned_node';

const mise = '[tools]\nbun = "1.3.10"\nnode = "24.12.0"\n';

test('the running Node matches the version mise.toml pins in [tools]', () => {
  assert.equal(nodeVersionMismatch(mise, 'v24.12.0\n'), null);
  assert.match(nodeVersionMismatch(mise, 'v24.12.1\n') ?? '', /running Node 24\.12\.1, but mise\.toml pins 24\.12\.0/);
  assert.match(nodeVersionMismatch(mise, '') ?? '', /running Node unknown/);
  assert.match(nodeVersionMismatch('[tools]\nbun = "1.3.10"\n', 'v24.12.0') ?? '', /pins no Node/);
  assert.match(nodeVersionMismatch('[tools]\nnode = "24"\n', 'v24.12.0') ?? '', /exact version/);
});
