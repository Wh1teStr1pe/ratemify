import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

function project() {
  const cwd = mkdtempSync(join(tmpdir(), 'ratings-suites-'));
  mkdirSync(join(cwd, 'tests'));
  function add(name: string, marker = '') {
    const file = join(cwd, 'tests', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "import { test } from 'node:test';\n" + marker + "\ntest('" + name + "', () => {});");
  }
  const run = (...args: string[]) => spawnSync(process.execPath, [resolve('scripts/testing/runner.ts'), ...args], { cwd, encoding: 'utf8' });
  return { cwd, add, run, remove: () => rmSync(cwd, { force: true, recursive: true }) };
}

test('paths partition tests once, preserving process isolation and JUnit reports on failure', () => {
  const p = project();
  try {
    assert.notEqual(p.run().status, 0);
    p.add('unit/domain/alpha.test.ts');
    p.add('integration/browser/site/web.test.ts');
    p.add('integration/browser/visual_regression/icon.pw.ts', "throw Error('Playwright only');");
    p.add('integration/architecture/types.test.ts');
    p.add('integration/presentation/first.test.ts', "import type { Page } from '@playwright/test';");
    p.add('integration/presentation/broken.test.ts', "test('failure', () => { throw Error('fixture'); });");
    for (const [suite, marker] of [['unit', 'alpha'], ['integration', 'failure'], ['browser', 'web'], ['architecture', 'types']] as const) {
      const result = p.run(suite, '--junit');
      assert.equal(result.status, suite === 'integration' ? 1 : 0, result.stderr);
      const xml = readFileSync(join(p.cwd, 'reports', suite, '0.xml'), 'utf8');
      assert.match(xml, new RegExp(marker));
      if (suite === 'integration') assert.match(readFileSync(join(p.cwd, 'reports', suite, '1.xml'), 'utf8'), /first/);
      else assert.doesNotMatch(xml, /broken/);
    }
    assert.notEqual(p.run('unknown').status, 0);
    const all = p.run();
    assert.equal(all.status, 1);
    assert.doesNotMatch(all.stderr, /Playwright only/);
    p.add('fixtures/browser/lost.test.ts');
    assert.match(p.run('unit').stderr, /lost.test.ts/);
  } finally { p.remove(); }
});

test('fast mode keeps architecture, unit and tooling checks without starting Chromium', () => {
  const p = project();
  try {
    p.add('unit/domain/key.test.ts');
    p.add('integration/architecture/imports.test.ts');
    p.add('integration/scripts/build/bundle.test.ts');
    p.add('integration/browser/site/home.test.ts', "throw Error('Chromium started');");
    const result = p.run('fast');
    assert.equal(result.status, 0, result.stderr);
    for (const name of ['key.test.ts', 'imports.test.ts', 'bundle.test.ts']) assert.ok(result.stderr.includes(name), result.stderr);
    assert.doesNotMatch(result.stderr, /home.test.ts/);
  } finally { p.remove(); }
});
