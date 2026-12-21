import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const yaml = (globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML;
type Workflow = { jobs: Record<string, {steps: {run?: string}[]}> };

test('one direct Playwright dependency owns Chromium for every current-browser job', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { devDependencies: Record<string, string> };
  assert.deepEqual(Object.keys(pkg.devDependencies).filter(name => name.includes('playwright')), ['@playwright/test']);
  for (const [file, jobs] of [
    ['delivery', ['browser', 'visual-regression', 'coverage']],
    ['maintenance', ['smoke', 'compatibility', 'full', 'endurance']],
  ] as const) {
    const workflow = yaml.parse(readFileSync('.github/workflows/' + file + '.yml', 'utf8')) as Workflow;
    for (const job of jobs) {
      const installs = workflow.jobs[job]!.steps.map(step => step.run).filter(run => run?.startsWith('bun') && run.endsWith(' chromium'));
      assert.deepEqual(installs, ['bun run playwright install --with-deps chromium'], job);
    }
  }
});

test('only compiler and Node type major updates need a planned Bun toolchain migration', () => {
  type Rule = { 'dependency-name': string; 'update-types': string[] };
  type Update = { 'package-ecosystem': string; directory: string; ignore?: Rule[] };
  const config = yaml.parse(readFileSync('.github/dependabot.yml', 'utf8')) as { updates: Update[] };
  const root = config.updates.find(update => update['package-ecosystem'] === 'bun' && update.directory === '/');
  assert.ok(root);
  assert.deepEqual(root.ignore?.slice().sort((a, b) => a['dependency-name'].localeCompare(b['dependency-name'])), ['@types/node', 'typescript'].map(name => ({
    'dependency-name': name, 'update-types': ['version-update:semver-major'],
  })));
});

test('Bun waits three days for patch versions and seven for minor versions', () => {
  type Update = { 'package-ecosystem': string; directory: string; cooldown?: Record<string, number> };
  const config = yaml.parse(readFileSync('.github/dependabot.yml', 'utf8')) as { updates: Update[] };
  const root = config.updates.find(update => update['package-ecosystem'] === 'bun' && update.directory === '/');
  assert.equal(root?.cooldown?.['semver-patch-days'], 3);
  assert.equal(root?.cooldown?.['semver-minor-days'], 7);
});

test('typed lint rejects new warnings on local and PR runs', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: { lint: string } };
  assert.match(pkg.scripts.lint, /--type-aware\b/);
  assert.match(pkg.scripts.lint, /--deny-warnings\b/);
  const workflow = yaml.parse(readFileSync('.github/workflows/delivery.yml', 'utf8')) as Workflow;
  assert.ok(workflow.jobs.lint!.steps.some(step => step.run === 'bun run lint'));
});
