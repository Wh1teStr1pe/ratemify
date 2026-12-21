import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baseline, report, upstream } from '../../../scripts/ci/upstream_revisions';

const lampa = upstream('lampa');
const commit = 'a'.repeat(40);
const digest = 'b'.repeat(64);
const files = Object.fromEntries(lampa.paths.map(path => [path, digest]));

test('only a complete reviewed revision can be used as the comparison baseline', () => {
  for (const id of ['lampa', 'cardify']) {
    const target = upstream(id);
    const pin = baseline(target, JSON.parse(readFileSync('.github/ci/upstream-revisions.json', 'utf8')));
    assert.deepEqual(Object.keys(pin.files).sort(), [...target.paths].sort());
  }
  for (const invalid of [null, {}, { commit, files: {} }, { commit }, { commit: 'main', files },
    { commit: [commit], files }, { commit, files: { ...files, 'css/app.css': [digest] } }]) {
    assert.throws(() => baseline(lampa, { lampa: invalid }), /Invalid upstream baseline/);
  }
  assert.throws(() => baseline(lampa, null), /Invalid upstream baseline/);
});

test('the summary names a changed file even when the other file is unavailable', () => {
  const values = new Map(Object.entries(files));
  values.delete('app.min.js');
  values.set('css/app.css', 'e'.repeat(64));
  const result = report(lampa, { commit, files }, 'd'.repeat(40), values);
  assert.deepEqual(result.warnings, ['app.min.js unavailable', 'css/app.css changed']);
  assert.match(result.summary, /app.min.js.*Unavailable/);
  assert.match(result.summary, /css\/app.css.*Changed/);
  assert.doesNotMatch(result.summary, /🟢/);
});

test('the summary links to the reviewed commit instead of an empty comparison when main matches it', () => {
  const result = report(lampa, { commit, files }, commit, new Map(Object.entries(files)));
  assert.doesNotMatch(result.summary, /\/compare\//);
  assert.ok(result.summary.includes('/commit/' + commit));
});
