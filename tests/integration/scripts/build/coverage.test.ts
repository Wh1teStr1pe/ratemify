import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

function collect(web: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'coverage-check-'));
  const subject = { hash: 'fixture', path: 'src/sample.ts', statementMap: {
    0: { start: { line: 1, column: 0 }, end: { line: 1, column: 1 } },
    1: { start: { line: 2, column: 0 }, end: { line: 2, column: 1 } },
  }, fnMap: {}, branchMap: {}, s: { 0: 0, 1: 0 }, f: {}, b: {} };
  const entry = (first: number, second: number) => ({
    'src/sample.ts': { ...subject, s: { 0: first, 1: second } },
    'scripts/sample.ts': { ...subject, path: 'scripts/sample.ts', s: { 0: first, 1: first } },
  });
  const put = (name: string, value: unknown) => writeFileSync(join(dir, name + '.json'), JSON.stringify(value));
  put('empty', entry(0, 0));
  put('bun-1', entry(1, 0));
  if (web) put('web-1', entry(0, 1));
  return { dir, put, baseline: () => entry(0, 0), run: () => spawnSync(process.execPath, ['scripts/coverage/report.ts', dir, join(dir, 'out')], { encoding: 'utf8' }),
    close: () => rmSync(dir, { recursive: true, force: true }) };
}

test('coverage unions browsers and Bun by location and reports plugin and tooling separately', () => {
  const fixture = collect(true);
  try {
    const run = fixture.run();
    assert.equal(run.status, 0, run.stderr);
    for (const scope of ['plugin', 'tools']) {
      const report = readFileSync(join(fixture.dir, 'out', scope, 'cobertura-coverage.xml'), 'utf8');
      assert.match(report, /lines-covered="2"/);
      assert.match(report, /lines-valid="2"/);
    }
  } finally { fixture.close(); }
});

test('coverage fails closed for missing browser data and stale maps', () => {
  const fixture = collect(false);
  try {
    assert.match(fixture.run().stderr, /Missing browser/);
    fixture.put('web-1', { 'src/unexpected.ts': {} });
    assert.match(fixture.run().stderr, /Unknown coverage/);
  } finally { fixture.close(); }
});

test('an uncovered branch or line fails a 100 percent gate even if other files pass', () => {
  const fixture = collect(true);
  try {
    fixture.put('web-1', { 'src/sample.ts': { hash: 'fixture', s: { 0: 1, 1: 0 }, f: {}, b: {} } });
    const run = fixture.run();
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Uncovered plugin/);
  } finally { fixture.close(); }
});

test('incomplete or inconsistent measurements cannot yield a green coverage gate', () => {
  const fixture = collect(true);
  try {
    fixture.put('web-1', { 'src/sample.ts': { hash: 'fixture', s: { 0: 1 }, f: {}, b: {} } });
    assert.match(fixture.run().stderr, /Stale coverage/);
    fixture.put('web-1', { 'src/sample.ts': { hash: 'fixture', s: { 0: 1, 1: 1 }, f: {}, b: {} } });
    rmSync(join(fixture.dir, 'bun-1.json'));
    assert.match(fixture.run().stderr, /Missing Bun/);
    fixture.put('empty', {});
    assert.match(fixture.run().stderr, /Empty coverage/);
  } finally { fixture.close(); }
});

test('a same-sized counter map from another build cannot satisfy a baseline', () => {
  const fixture = collect(true);
  try {
    fixture.put('web-1', { 'src/sample.ts': { hash: 'unrelated', s: { 0: 1, 1: 1 }, f: {}, b: {} } });
    assert.match(fixture.run().stderr, /Stale coverage/);
  } finally { fixture.close(); }
});

test('a malformed branch vector and a missing scope cannot masquerade as full coverage', () => {
  const fixture = collect(true);
  try {
    const baseline = fixture.baseline();
    const sample = baseline['src/sample.ts'];
    fixture.put('empty', { 'src/sample.ts': sample });
    assert.match(fixture.run().stderr, /Missing tools baseline/);
    fixture.put('empty', { 'scripts/sample.ts': baseline['scripts/sample.ts'] });
    assert.match(fixture.run().stderr, /Missing plugin baseline/);
    const branch = { ...sample, b: { 0: [0, 0] } };
    fixture.put('empty', { ...baseline, 'src/sample.ts': branch });
    fixture.put('bun-1', { 'src/sample.ts': { ...branch, b: { 0: [1] } } });
    fixture.put('web-1', { 'src/sample.ts': { ...branch, b: { 0: [1] } } });
    assert.match(fixture.run().stderr, /Invalid branch counters/);
  } finally { fixture.close(); }
});

test('only complementary branch outcomes in the same source can close the branch gate', () => {
  const fixture = collect(true);
  try {
    const baseline = fixture.baseline();
    const original = baseline['src/sample.ts'];
    const loc = original.statementMap[0];
    const sample = { ...original, b: { 0: [0, 0] } };
    sample.branchMap = { 0: { type: 'if', loc, locations: [loc, sample.statementMap[1]], line: 1 } };
    baseline['src/sample.ts'] = sample;
    const source = (count: number[]) => ({ ...sample, b: { 0: count }, s: { 0: 1, 1: 1 } });
    fixture.put('empty', baseline);
    fixture.put('bun-1', { 'src/sample.ts': source([1, 0]), 'scripts/sample.ts': { ...baseline['scripts/sample.ts'], s: { 0: 1, 1: 1 } } });
    fixture.put('web-1', { 'src/sample.ts': source([1, 0]) });
    assert.match(fixture.run().stderr, /Uncovered plugin branches: 1/);
    fixture.put('web-1', { 'src/sample.ts': source([0, 1]) });
    assert.equal(fixture.run().status, 0);
  } finally { fixture.close(); }
});

test('the public report links to both HTML trees and keeps raw data outside Pages', () => {
  const fixture = collect(true);
  try {
    assert.equal(fixture.run().status, 0);
    const root = join(fixture.dir, 'out/public');
    const page = readFileSync(join(root, 'index.html'), 'utf8');
    assert.match(readFileSync(join(root, 'badge.svg'), 'utf8'), /Line coverage: 100%/);
    for (const scope of ['plugin', 'tools']) {
      assert.ok(page.includes('href="' + scope + '/"'));
      assert.match(readFileSync(join(root, scope, 'index.html'), 'utf8'), /sample.ts.html/);
      assert.ok(readFileSync(join(root, scope, 'base.css')).length);
    }
    const names = readdirSync(root, { recursive: true, encoding: 'utf8' });
    assert.ok(!names.some(name => /\.(json|xml|info|md)$/.test(name)));
  } finally { fixture.close(); }
});

test('a failed gate still reports measured counts and a combined line percentage', () => {
  const fixture = collect(true);
  try {
    fixture.put('web-1', { 'src/sample.ts': { hash: 'fixture', s: { 0: 1, 1: 0 }, f: {}, b: {} } });
    assert.equal(fixture.run().status, 1);
    const read = (name: string) => readFileSync(join(fixture.dir, 'out', name), 'utf8');
    assert.match(read('public/badge.svg'), /Line coverage: 75%/);
    assert.match(read('summary.md'), /Scope \| Lines \| Statements \| Functions \| Branches/);
    assert.match(read('summary.md'), /Plugin \| 50% \(1\/2\) \| 50% \(1\/2\) \| — \| —/);
    assert.match(read('summary.md'), /Tools \| 100% \(2\/2\)/);
    assert.match(read('public/index.html'), /50% \(1\/2\)/);
  } finally { fixture.close(); }
});

test('empty executable line maps cannot produce a green badge or pass the gate', () => {
  const fixture = collect(true);
  try {
    const empty = { hash: 'fixture', s: {}, f: {}, b: {}, statementMap: {}, fnMap: {}, branchMap: {} };
    for (const file of ['empty', 'bun-1', 'web-1']) {
      fixture.put(file, { 'src/sample.ts': { ...empty, path: 'src/sample.ts' },
        'scripts/sample.ts': { ...empty, path: 'scripts/sample.ts' } });
    }
    const result = fixture.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No executable lines/);
  } finally { fixture.close(); }
});

test('the compact badge shows coverage without a tooltip and names the metric for screen readers', () => {
  const fixture = collect(true);
  try {
    assert.equal(fixture.run().status, 0);
    const badge = readFileSync(join(fixture.dir, 'out/public/badge.svg'), 'utf8');
    assert.deepEqual([...badge.matchAll(/<text [^>]+>([^<]+)<\/text>/g)].map(match => match[1]), ['coverage', '100%']);
    assert.match(badge, /width="104" height="20"/);
    assert.match(badge, /fill="#343942"/);
    assert.match(badge, /fill="#147447"/);
    assert.match(badge, /aria-label="Line coverage: 100%"/);
    assert.doesNotMatch(badge, /<title\b|\stitle=/);
  } finally { fixture.close(); }
});
