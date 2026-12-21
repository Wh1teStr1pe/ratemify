import { test } from 'node:test';
import assert from 'node:assert/strict';
import { typosVersionMismatch } from '../../../scripts/checks/typos/pinned_typos';

const mise = '[tools]\nbun = "1.3.10"\ntypos = "1.51.1"\n';

test('the running typos matches the version mise.toml pins in [tools]', () => {
  assert.equal(typosVersionMismatch(mise, 'typos-cli 1.51.1\n'), null);
  assert.match(typosVersionMismatch(mise, 'typos-cli 1.51.2\n') ?? '', /running typos 1\.51\.2, but mise\.toml pins 1\.51\.1/);
  assert.match(typosVersionMismatch(mise, '') ?? '', /running typos unknown/);
  assert.match(typosVersionMismatch('[tools]\nbun = "1.3.10"\n', 'typos-cli 1.51.1') ?? '', /pins no typos/);
  assert.match(typosVersionMismatch('[env]\ntypos = "1.51.1"\n', 'typos-cli 1.51.1') ?? '', /pins no typos/);
});
