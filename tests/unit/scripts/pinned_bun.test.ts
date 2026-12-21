import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bunPinMismatches, bunVersionMismatch, pinnedBunVersion } from '../../../scripts/checks/bun/pinned_bun';

test('the pinned Bun comes from packageManager, with or without a hash', () => {
  assert.equal(pinnedBunVersion({ packageManager: 'bun@1.3.10' }), '1.3.10');
  assert.equal(pinnedBunVersion({ packageManager: 'bun@1.3.10+sha512.abc' }), '1.3.10');
  assert.equal(pinnedBunVersion({ packageManager: 'npm@10.0.0' }), null);
  assert.equal(pinnedBunVersion({}), null);
});

test('a different running Bun is a mismatch with a hint, the same one is not', () => {
  assert.equal(bunVersionMismatch('1.3.10', '1.3.10'), null);
  assert.match(bunVersionMismatch('1.3.10', '1.4.5') ?? '', /1\.4\.5.*1\.3\.10/);
  assert.match(bunVersionMismatch(null, '1.4.5') ?? '', /packageManager/);
});

test('engines and mise pin the same Bun as packageManager', () => {
  const pinned = { packageManager: 'bun@1.3.10', engines: { bun: '1.3.10' } };
  assert.deepEqual(bunPinMismatches(pinned, '[tools]\nbun = "1.3.10"\ntypos = "1.51.1"\n'), []);
  assert.deepEqual(bunPinMismatches(pinned, '[env]\nbun = "1.3.10"\n[tools]\nbun = "1.3.9"\n'), ['mise.toml pins Bun 1.3.9, not 1.3.10']);
  assert.deepEqual(bunPinMismatches({ ...pinned, engines: { bun: '1.0.0' } }, '[tools]\nbun = "1.2.0"\n'),
    ['package.json engines.bun is 1.0.0, not 1.3.10', 'mise.toml pins Bun 1.2.0, not 1.3.10']);
  assert.deepEqual(bunPinMismatches(pinned, 'typos = "1.51.1"\n'), ['mise.toml pins Bun none, not 1.3.10']);
});

test('a pin or a running Bun with a suffix is not the pinned release', () => {
  for (const pin of ['bun@1.3.10-canary.1', 'bun@1.3.10 ', 'bun@1.3.100']) assert.notEqual(pinnedBunVersion({ packageManager: pin }), '1.3.10', pin);
  for (const running of ['1.3.100', '1.3.10-canary.1']) assert.match(bunVersionMismatch('1.3.10', running) ?? '', /running Bun/, running);
  assert.deepEqual(bunPinMismatches({ engines: { bun: '1.0.0' } }, '[tools]\nbun = "1.2.0"\n'), []);
});

test('the packageManager pin is a dotted version, not any three numbers', () => {
  for (const pin of ['bun@1x3x10', 'bun@1.3', 'bun@v1.3.10', 'npm@1.3.10', 'xbun@1.3.10', 'bun@1.3.10 ']) assert.equal(pinnedBunVersion({ packageManager: pin }), null, pin);
});

test('a non-string engine cannot impersonate the pinned Bun release', () => {
  const pkg = { packageManager: 'bun@1.3.10', engines: { bun: ['1.3.10'] } };
  assert.equal(bunPinMismatches(pkg, '[tools]\nbun = "1.3.10"\n').length, 1);
});
