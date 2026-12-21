import { test } from 'node:test';
import assert from 'node:assert/strict';
import { miseToolVersion } from '../../../scripts/checks/mise_tools';
import { typosVersionMismatch } from '../../../scripts/checks/typos/pinned_typos';

test('a tool version is read from the [tools] table only', () => {
  const mise = '# Pins\n[env]\nbun = "0.0.1"\n\n[tools]\n# The bundle needs this Bun.\nbun = "1.3.10"\ntypos = \'1.51.1\'\n\n[settings]\ntypos = "9"\n';
  assert.deepEqual([miseToolVersion(mise, 'bun'), miseToolVersion(mise, 'typos'), miseToolVersion(mise, 'prek')], ['1.3.10', '1.51.1', null]);
  assert.equal(miseToolVersion('bun = "1.3.10"\n', 'bun'), null);
  assert.equal(miseToolVersion('[ tools ]\n"bun" = "1.3.10"\n', 'bun'), '1.3.10');
});

test('the running typos must be the pinned one', () => {
  const mise = '[tools]\ntypos = "1.51.1"\n';
  assert.equal(typosVersionMismatch(mise, 'typos-cli 1.51.1\n'), null);
  assert.match(typosVersionMismatch(mise, 'typos-cli 1.52.0\n') ?? '', /1\.52\.0.*1\.51\.1/);
  assert.match(typosVersionMismatch('[tools]\n', 'typos-cli 1.51.1\n') ?? '', /pins no typos/);
  assert.match(typosVersionMismatch(mise, '') ?? '', /unknown/);
});
