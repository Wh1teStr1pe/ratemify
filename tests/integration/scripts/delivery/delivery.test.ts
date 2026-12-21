import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

type Job = {
  name: string;
  if?: string;
  needs?: string[];
  permissions?: Record<string, string>;
  steps: { uses?: string; run?: string; with?: Record<string, unknown> }[];
};
type Workflow = { permissions: object; on: Record<string, unknown>; jobs: Record<string, Job> };
const path = '.github/workflows/delivery.yml';
const yaml = (globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML;
const workflow = () => yaml.parse(readFileSync(path, 'utf8')) as Workflow;

test('marking an unchanged draft ready keeps the original checks running', () => {
  const { on } = workflow();
  const pull = on.pull_request as { types: string[]; branches: string[] };
  assert.deepEqual(pull.branches, ['main']);
  const triggers = (actions: string[]) => actions.filter(action => pull.types.includes(action));
  assert.deepEqual(triggers(['opened', 'ready_for_review']), ['opened']);
  assert.deepEqual(triggers(['reopened', 'synchronize', 'edited']), ['reopened', 'synchronize', 'edited']);
});

test('untrusted changes cannot publish releases, attestations or Pages', () => {
  const { jobs, permissions, on } = workflow();
  assert.deepEqual(Object.keys(on).sort(), ['pull_request', 'push', 'workflow_dispatch']);
  assert.deepEqual(permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(jobs).filter(name => Object.values(jobs[name]!.permissions ?? {}).includes('write')).sort(), ['codeql', 'dependency-update', 'deploy', 'preview', 'release']);
  assert.deepEqual(jobs.deploy!.permissions, { pages: 'write', 'id-token': 'write' });
  assert.deepEqual(jobs.release!.permissions, { contents: 'write', attestations: 'write', 'id-token': 'write' });
  for (const job of [jobs.release!, jobs.site!]) {
    assert.match(job.if!, /github.ref == 'refs\/heads\/main'/);
    assert.match(job.if!, /github.event_name != 'pull_request'/);
    assert.ok(job.needs?.includes('required') && job.needs.includes('package'));
  }
  assert.match(jobs.release!.if!, /github.event_name == 'workflow_dispatch' && inputs.release/);
  assert.deepEqual(jobs.deploy!.needs, ['site']);
  assert.deepEqual(jobs.smoke!.needs, ['site', 'deploy']);
  for (const job of Object.values(jobs)) for (const step of job.steps ?? []) {
    if (step.uses && !step.uses.startsWith('./')) assert.match(step.uses, /@[a-f0-9]{40}$/);
    if (step.uses?.startsWith('actions/checkout@')) assert.equal(step.with?.['persist-credentials'], false);
  }
});

test('release uses the verified artifact, never checks out or rebuilds with write access', () => {
  const { jobs } = workflow();
  const steps = jobs.release!.steps;
  assert.ok(steps.some(step => step.uses?.startsWith('actions/download-artifact@')));
  assert.ok(steps.some(step => step.uses?.startsWith('actions/attest@')));
  assert.ok(!steps.some(step => step.uses?.startsWith('actions/checkout@')));
  const script = steps.map(step => step.run).join('\n');
  assert.match(script, /gh release create/);
  assert.match(script, /--target "\$GITHUB_SHA"/);
  assert.doesNotMatch(script, /bun install|bun run build|--clobber/);
  const lint = spawnSync('actionlint', [path], { encoding: 'utf8' });
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
});

test('CI runs repository gates, validates Actions, audits dependencies and publishes the SBOM', () => {
  const { jobs } = workflow();
  const commands = (name: string) => jobs[name]!.steps.map(step => step.run).join('\n');
  assert.match(commands('quality'), /prek run --all-files/);
  assert.match(commands('quality'), /check_pushed_commits\.ts --ci/);
  assert.match(commands('workflows'), /zizmor --offline/);
  assert.match(commands('security'), /bun audit --audit-level=high/);
  assert.match(commands('secrets'), /gitleaks-history/);
  for (const id of ['unit', 'integration', 'browser', 'architecture']) {
    assert.match(commands(id), new RegExp('scripts/testing/runner.ts ' + id + ' --junit'));
  }
  assert.match(commands('coverage'), /bun run coverage/);
  assert.match(commands('diff'), /diff-cover/);
  assert.match(commands('visual-regression'), /bun run test:visual-regression/);
  assert.match(commands('package'), /syft scan file:bun.lock/);
  assert.match(commands('release'), /sbom.cdx.json/);
  assert.match(commands('smoke'), /sha256sum/);
  assert.ok(jobs.required!.needs?.includes('quality'));
});

test('the release token verifies the published immutable object without administration access', () => {
  const commands = workflow().jobs.release!.steps.map(step => step.run).join('\n');
  assert.doesNotMatch(commands, /\/immutable-releases/);
  assert.match(commands, /releases\/tags\/\$TAG.*\.immutable/);
});

test('the frozen lockfile admits only registry packages with SHA-512 integrity', () => {
  const json = (globalThis as unknown as { Bun: { JSONC: { parse(text: string): unknown } } }).Bun.JSONC;
  const { packages } = json.parse(readFileSync('bun.lock', 'utf8')) as { packages: Record<string, unknown[]> };
  assert.ok(Object.keys(packages).length > 0);
  for (const [name, entry] of Object.entries(packages)) {
    assert.equal(entry[1], '', name);
    assert.match(String(entry[entry.length - 1]), /^sha512-[A-Za-z0-9+/]{86}==$/, name);
  }
});

test('every check reaches a single fail-closed gate, and browser jobs use the built file', () => {
  const { jobs } = workflow();
  const checks = ['quality', 'pr', 'lint', 'types', 'workflows', 'secrets', 'security', 'codeql',
    'build', 'architecture', 'unit', 'integration', 'browser', 'visual-regression', 'coverage', 'diff'];
  assert.deepEqual([...jobs.required!.needs!].sort(), checks.sort());
  assert.equal(jobs.required!.name, 'ci / required');
  assert.match(jobs.required!.if!, /always/);
  assert.ok(jobs.required!.steps.some(step => step.uses?.startsWith('re-actors/alls-green@')));
  for (const key of ['browser', 'visual-regression', 'package']) {
    assert.ok(jobs[key]!.needs?.includes('build'));
    assert.ok(jobs[key]!.steps.some(step => step.uses?.startsWith('actions/download-artifact@')));
  }
  assert.ok(jobs.package!.needs!.includes('required'));
  assert.equal(new Set(Object.values(jobs).map(job => job.name)).size, Object.keys(jobs).length);
  for (const job of Object.values(jobs)) assert.match(job.name, /^[a-z]+ \/ [a-z0-9-]+$/);
});

test('coverage feeds the Actions summary and only the public report reaches the Pages artifact', () => {
  const { jobs } = workflow();
  const summary = jobs.coverage!.steps.find(step => step.run?.includes('GITHUB_STEP_SUMMARY'));
  assert.ok(summary?.run?.includes('reports/coverage/summary.md'));
  const site = jobs.site!.steps;
  const download = site.findIndex(step => step.uses?.startsWith('actions/download-artifact@') && step.with?.name === 'coverage');
  assert.ok(download >= 0);
  assert.deepEqual(site[download]!.with, { name: 'coverage', path: 'coverage' });
  const publish = site.findIndex(step => step.run?.includes('mv coverage/public public/coverage'));
  assert.ok(download < publish && publish < site.findIndex(step => step.uses?.startsWith('actions/upload-pages-artifact@')));
  const smoke = jobs.smoke!.steps.map(step => step.run).join('\n');
  assert.match(smoke, /check coverage\/index.html/);
  assert.match(smoke, /check coverage\/badge.svg/);
});

test('CI runs all three test layout hooks in the required repository job', () => {
  const steps = workflow().jobs.quality!.steps;
  const command = steps.find(step => step.run?.includes('prek run --all-files'))!.run!;
  for (const id of ['test-structure', 'test-naming', 'test-discovery']) {
    assert.equal(command.split(/\s+/).filter(token => token === id).length, 1);
  }
});
