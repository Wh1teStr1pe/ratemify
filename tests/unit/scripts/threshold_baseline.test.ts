import { test } from 'node:test';
import assert from 'node:assert/strict';
import { raisedThresholds, thresholdsIn } from '../../../scripts/checks/thresholds/threshold_baseline';

const committed = "export const maxFanOut = 14;\nexport const maxProductionLines = 150;\nconst other = 3;\n";

test('thresholds are the exported numeric constants', () => {
  assert.deepEqual(thresholdsIn(committed), new Map([['maxFanOut', 14], ['maxProductionLines', 150]]));
  assert.deepEqual(thresholdsIn('export const maxComplexity = 1_000;'), new Map([['maxComplexity', 1000]]));
});

test('a threshold may go down or stay, never up or away', () => {
  assert.deepEqual(raisedThresholds(committed, committed.replace('14', '12')), []);
  assert.deepEqual(raisedThresholds(committed, committed.replace('150', '151')), ['maxProductionLines: 150 -> 151']);
  assert.deepEqual(raisedThresholds(committed, 'export const maxProductionLines = 150;\n'), ['maxFanOut: removed']);
  assert.deepEqual(raisedThresholds(null, committed), []);
});

test('thresholds are read from declarations, not from comments or a missing semicolon', () => {
  const disguised = '/*\nexport const maxFanOut = 14;\n*/\nexport const maxFanOut = 140\nexport const maxProductionLines = 150;\n';
  assert.deepEqual(raisedThresholds(committed, disguised), ['maxFanOut: 14 -> 140']);
  assert.deepEqual(thresholdsIn('// export const maxFanOut = 1;\nexport const maxFanOut = 0x10;'), new Map([['maxFanOut', 16]]));
});

test('a threshold that is no longer a number literal counts as removed', () => {
  for (const staged of ['export const maxFanOut = 14 + 1;', 'export let maxFanOut = 14;', 'export const maxFanOut: number = Infinity;', 'const maxFanOut = 14;']) {
    assert.deepEqual(raisedThresholds('export const maxFanOut = 14;', staged), ['maxFanOut: removed'], staged);
  }
});
