import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import ts from 'typescript';
import { requestTimeout, upstream } from '../../../../scripts/ci/upstream_revisions';

type Job = { name: string; if: string; permissions?: Record<string, string>; steps: {uses?: string; run?: string}[] };
type Schedule = { on: { schedule: {cron: string}[]; workflow_dispatch: unknown }; jobs: Record<string, Job> };
const yaml = (globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML;

test('maintenance has independent bounded schedules and no release permissions', () => {
  const path = '.github/workflows/maintenance.yml';
  const config = yaml.parse(readFileSync(path, 'utf8')) as Schedule;
  assert.deepEqual(config.on.schedule.map(job => job.cron), ['17 4 * * *', '37 4 * * 2', '17 5 1 * *']);
  assert.ok(config.on.workflow_dispatch);
  for (const [cron, expected] of [
    ['17 4 * * *', ['dependencies', 'workflows', 'smoke']],
    ['37 4 * * 2', ['codeql', 'secrets', 'property', 'mutation', 'compatibility', 'integrity', 'scorecard']],
    ['17 5 1 * *', ['full', 'endurance']],
  ] as const) {
    for (const key of expected) assert.ok(config.jobs[key]!.if.includes(cron), key);
  }
  for (const job of Object.values(config.jobs)) {
    assert.match(job.name.replace('${{ matrix.shard }}', 'domain').replace('${{ matrix.layer }}', 'domain'), /^[a-z]+ \/ [a-z0-9-]+$/);
    for (const [key, value] of Object.entries(job.permissions ?? {})) {
      if (value === 'write') assert.equal(key, 'security-events');
    }
    for (const step of job.steps) {
      if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
      assert.doesNotMatch(step.run ?? '', /gh release create|git push|gh pr merge/);
    }
  }
  const lint = spawnSync('actionlint', [path], { encoding: 'utf8' });
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
});

test('scheduled jobs use the pinned compatibility browser and exercise seeded and live fixtures', () => {
  const text = readFileSync('.github/workflows/maintenance.yml', 'utf8');
  assert.match(text, /npm ci .*--ignore-scripts/);
  assert.match(readFileSync('tests/fixtures/browser/browser.ts', 'utf8'), /RATINGS_BROWSER/);
  assert.match(readFileSync('tests/integration/application/session_model.test.ts', 'utf8'), /RATINGS_EXTENDED/);
  for (const file of ['live_downloads', 'endurance']) {
    assert.match(readFileSync('tests/integration/browser/lampa/' + file + '.ts', 'utf8'), /launchBrowser/);
  }
});

test('monthly mutation analysis covers every production layer and forces a fresh run', () => {
  const text = readFileSync('.github/workflows/maintenance.yml', 'utf8');
  assert.match(text, /--force/);
  for (const layer of ['domain', 'application', 'infrastructure', 'presentation', 'bootstrap']) {
    assert.ok(text.includes('src/' + layer), layer);
  }
  assert.match(text, /fail-fast: false/);
  assert.match(text, /timeout-minutes: 30/);
});

test('a cold weekly run splits the complete mutation scope without overlapping work or reports', () => {
  const { jobs } = yaml.parse(readFileSync('.github/workflows/maintenance.yml', 'utf8')) as Schedule;
  const job = jobs.mutation as Job & {
    strategy?: { matrix: { include: { shard: string; sources: string }[] } };
  };
  const config = JSON.parse(readFileSync('stryker.config.json', 'utf8')) as { mutate: string[] };
  const expected = config.mutate.flatMap(pattern => globSync(pattern)).sort();
  const parts = job.strategy?.matrix.include ?? [];
  assert.ok(parts.length > 1, 'one runner timed out on the full weekly workload');
  const files = parts.flatMap(part => {
    const matches = globSync(part.sources);
    assert.ok(matches.length && matches.length < expected.length / 2, part.shard);
    return matches;
  });
  assert.deepEqual(files.sort(), expected);
  assert.equal(new Set(parts.map(part => part.shard)).size, parts.length);
  const steps = job.steps as { run?: string; env?: Record<string, string>; with?: Record<string, string> }[];
  const command = steps.find(step => step.run?.includes('bun run mutation'));
  assert.equal(command?.env?.SOURCES, '${{ matrix.sources }}');
  assert.match(command?.run ?? '', /--mutate "\$SOURCES"/);
  for (const key of ['key', 'restore-keys', 'name']) {
    const value = steps.find(step => step.with?.[key])?.with?.[key];
    assert.ok(value?.includes('${{ matrix.shard }}'), key);
  }
});

test('the CUB mutation runs include every adapter suite, including cooldown and HTTP-date tests', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
  const mutation = JSON.parse(readFileSync('stryker.config.json', 'utf8')) as { commandRunner: { command: string } };
  const { jobs } = yaml.parse(readFileSync('.github/workflows/maintenance.yml', 'utf8')) as Schedule;
  const monthly = jobs.full as Job & { strategy: { matrix: { include: { layer: string; command: string }[] } } };
  const infrastructure = monthly.strategy.matrix.include.find(item => item.layer === 'infrastructure')!;
  const weekly = jobs.mutation!.steps.find(step => step.run?.includes('bun run mutation'))!;
  for (const command of [mutation.commandRunner.command, infrastructure.command, weekly.run!]) {
    assert.match(command, /\bbun run test:cub\b/);
  }
  const filters = pkg.scripts['test:cub']!.split(' ').slice(2);
  for (const file of globSync('tests/integration/**/*.test.ts')) {
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'));
    if (!importedFiles.some(item => item.fileName.includes('/infrastructure/external/cub/'))) continue;
    assert.ok(filters.some(filter => file === filter || (filter.endsWith('/') && file.startsWith(filter))), file);
  }
});

test('monthly jobs execute the behavioral suites for each mutated boundary', () => {
  const { jobs } = yaml.parse(readFileSync('.github/workflows/maintenance.yml', 'utf8')) as Schedule;
  type Part = { sources: string; command: string };
  const full = jobs.full as Job & { strategy: { matrix: { include: Part[] } } };
  const matrix = full.strategy.matrix.include;
  for (const [file, suites] of [
    ['src/domain/entities/rated_title.ts', ['integration/application', 'unit/domain']],
    ['src/infrastructure/repositories/indexeddb/indexeddb_connection.ts', ['integration/infrastructure/indexeddb/indexeddb_connection.test.ts']],
    ['src/infrastructure/repositories/indexeddb/schema/ratings_v1.ts', ['integration/infrastructure/indexeddb/indexeddb.test.ts']],
    ['src/infrastructure/system/session_diagnostics.ts', ['integration/infrastructure/system_ports_contract.test.ts']],
    ['src/presentation/lampa/host/host_event.ts', ['integration/presentation/host_events.test.ts', 'integration/presentation']],
    ['src/presentation/lampa/views/detail_ratings_view.ts', ['integration/presentation/detail_ratings.test.ts', 'integration/presentation']],
  ] as const) {
    const part = matrix.find(row => row.sources.split(',').some(pattern => globSync(pattern).includes(file)));
    assert.ok(part, file);
    if (!file.endsWith('/indexeddb_connection.ts')) assert.ok(!part.command.includes('indexeddb_connection.test.ts'));
    const tests = part.command.split(' ').filter(token => token.startsWith('tests/')).flatMap(pattern => globSync(pattern))
      .flatMap(path => path.endsWith('.ts') ? [path] : [path, ...globSync(path + '/**/*.test.ts')]);
    assert.equal(new Set(tests).size, tests.length, file + ' has overlapping test paths');
    for (const suite of suites) assert.ok(tests.includes('tests/' + suite), file + ' needs ' + suite);
  }
});

test('daily maintenance reports Lampa and Cardify separately without gating delivery', () => {
  const { jobs } = yaml.parse(readFileSync('.github/workflows/maintenance.yml', 'utf8')) as Schedule;
  const delivery = readFileSync('.github/workflows/delivery.yml', 'utf8');
  for (const id of ['lampa', 'cardify']) {
    const job = jobs[id];
    assert.ok(job, 'Missing daily monitor for ' + id);
    assert.equal(job.name, 'compatibility / ' + id);
    assert.equal(job.if, jobs.dependencies!.if);
    assert.ok(!('needs' in job));
    assert.deepEqual(job.permissions, { contents: 'read' });
    assert.ok(job.steps.some(step => step.run === 'bun scripts/ci/check_upstream.ts ' + id));
    assert.ok(!delivery.includes('check_upstream.ts'));
  }
});

test('even serial upstream timeouts leave two minutes for setup and reporting', () => {
  const { jobs } = yaml.parse(readFileSync('.github/workflows/maintenance.yml', 'utf8')) as Schedule;
  for (const id of ['lampa', 'cardify']) {
    const job = jobs[id] as Job & { 'timeout-minutes': number };
    const limits = [requestTimeout(), requestTimeout(), ...upstream(id).paths.map(requestTimeout)];
    assert.ok(limits.every(ms => ms > 0));
    const total = limits.reduce((sum, ms) => sum + ms, 0);
    assert.ok(total <= (job['timeout-minutes'] - 2) * 60_000, id + ' allows ' + total + ' ms of API calls');
  }
});
