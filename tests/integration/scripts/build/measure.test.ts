import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

test('coverage isolates the build, visits all runtime suites and propagates suite and report failures', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'ratings-measure-'));
  const put = (file: string, value: string) => writeFileSync(join(cwd, file), value);
  try {
    for (const dir of ['src', 'scripts/coverage', 'scripts/testing', 'tests', 'assets', 'site', '.github', 'docs']) {
      mkdirSync(join(cwd, dir), { recursive: true });
    }
    for (const file of ['README.md', '.dependency-cruiser.cjs', 'stryker.config.json', 'cliff.toml', 'package.json',
      'bun.lock', 'LICENSE', 'THIRD_PARTY_NOTICES.md', '.pre-commit-config.yaml', 'mise.toml', 'tsconfig.json',
      'tsconfig.core.json', 'tsconfig.tests.json', 'tsconfig.scripts.json']) put(file, '');
    put('src/index.ts', 'export const value = 1;');
    put('src/index.txt', 'not code');
    put('src/types.ts', 'export type Id = string;');
    put('ratemify.js', 'original');
    put('scripts/build.ts', "import { writeFileSync } from 'node:fs'; writeFileSync('ratemify.js', 'instrumented');");
    put('scripts/testing/runner.ts', "console.log('suite',process.argv[2]); if (process.env.FAIL === process.argv[2]) process.exitCode = 1;");
    put('scripts/coverage/report.ts', `import { readFileSync } from 'node:fs';
      const metadata = JSON.parse(readFileSync(process.argv[2] + '/empty.json'));
      console.log('baseline', Object.keys(metadata).sort().join(','));
      if (process.env.FAIL === 'report') process.exitCode = 1;`);
    for (const fail of ['', 'integration', 'report']) {
      const result = spawnSync(process.execPath, [resolve('scripts/coverage/measure.ts')], {
        cwd, encoding: 'utf8', env: { ...process.env, FAIL: fail },
      });
      assert.equal(result.status, fail ? 1 : 0, result.stderr);
      assert.match(result.stdout, /suite unit\nsuite integration\nsuite browser\n/);
      assert.match(result.stdout, /baseline scripts\/build.ts,scripts\/coverage\/report.ts,scripts\/testing\/runner.ts,src\/index.ts\n/);
      assert.deepEqual(readdirSync(join(cwd, '.coverage-work')), []);
      assert.equal(readFileSync(join(cwd, 'ratemify.js'), 'utf8'), 'original');
    }
    put('scripts/build.ts', "throw Error('build failed');");
    const broken = spawnSync(process.execPath, [resolve('scripts/coverage/measure.ts')], { cwd, encoding: 'utf8' });
    assert.notEqual(broken.status, 0);
    assert.match(broken.stderr, /build failed/);
    assert.deepEqual(readdirSync(join(cwd, '.coverage-work')), []);
  } finally { rmSync(cwd, { force: true, recursive: true }); }
});

test('a missing counter snapshot cannot create a bogus report file', async () => {
  const { record } = await import('../../../../scripts/coverage/record');
  const cwd = mkdtempSync(join(tmpdir(), 'ratings-empty-'));
  const previous = process.env.RATINGS_COUNTERS;
  try {
    process.env.RATINGS_COUNTERS = cwd;
    record('web', undefined);
    assert.deepEqual(readdirSync(cwd), []);
  } finally {
    if (previous === undefined) delete process.env.RATINGS_COUNTERS;
    else process.env.RATINGS_COUNTERS = previous;
    rmSync(cwd, { force: true, recursive: true });
  }
});
