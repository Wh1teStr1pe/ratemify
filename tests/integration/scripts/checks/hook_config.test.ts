import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));

interface Hook { id: string; entry?: string; stages?: string[]; always_run?: boolean; pass_filenames?: boolean; types?: string[]; priority?: number }
interface Config { minimum_prek_version?: string; default_stages: string[]; repos: { repo: string; hooks: Hook[] }[] }

const yaml = (globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML;
const config = yaml.parse(readFileSync(join(root, '.pre-commit-config.yaml'), 'utf8')) as Config;
const hooks = config.repos.flatMap(repo => repo.hooks);
const local = config.repos.filter(repo => repo.repo === 'local').flatMap(repo => repo.hooks);
const stages = (hook: Hook) => hook.stages ?? config.default_stages;
const byId = (id: string) => hooks.find(hook => hook.id === id) ?? assert.fail('no hook ' + id);

function commands(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? commands(join(directory, entry.name))
    : /^check_.*\.ts$/.test(entry.name) ? [relative(root, join(directory, entry.name))] : []);
}

test('every repository check command runs in exactly one hook', () => {
  for (const command of commands(join(root, 'scripts/checks'))) {
    assert.equal(local.filter(hook => hook.entry === 'bun ' + command).length, 1, command);
  }
});

test('a hook that takes no file names runs on every commit, so deleting or renaming a file cannot skip it', () => {
  for (const hook of local.filter(hook => hook.pass_filenames === false)) assert.equal(hook.always_run, true, hook.id);
  for (const hook of local.filter(hook => hook.pass_filenames !== false && hook.id !== 'commit-message')) assert.deepEqual(hook.types, ['text'], hook.id);
});

test('checks of a change run on commit and on each pushed commit, checks of the tree on commit and push', () => {
  for (const id of ['gitleaks', 'accepted-adrs', 'boundary-adr', 'threshold-baseline', 'fast-tests']) assert.deepEqual(stages(byId(id)), ['pre-commit'], id);
  assert.deepEqual(stages(byId('commit-message')), ['commit-msg']);
  for (const id of ['gitleaks-history', 'pushed-commits', 'full-suite']) assert.deepEqual(stages(byId(id)), ['pre-push'], id);
  const tree = local.filter(hook => !['gitleaks', 'gitleaks-history', 'accepted-adrs', 'boundary-adr', 'threshold-baseline', 'fast-tests', 'commit-message', 'pushed-commits', 'full-suite'].includes(hook.id));
  for (const hook of tree) assert.deepEqual(stages(hook), ['pre-commit', 'pre-push'], hook.id);
  assert.equal(byId('lockfile').always_run, true);
  assert.match(config.minimum_prek_version ?? '', /^\d+\.\d+\.\d+$/);
});

const both = ['pre-commit', 'pre-push'];
const commit = ['pre-commit'];
const push = ['pre-push'];
const fastTests = 'bun scripts/testing/runner.ts fast';

// Every hook, in order, with what it runs, when, and in which priority group. A hook removed,
// added, retargeted or moved out of its stage fails here.
const expected: readonly (readonly [string, string | null, readonly string[], number])[] = [
  ['trailing-whitespace', null, both, 0],
  ['end-of-file-fixer', null, both, 1],
  ['check-merge-conflict', null, both, 10],
  ['check-json', null, both, 10],
  ['check-yaml', null, both, 10],
  ['check-toml', null, both, 10],
  ['check-added-large-files', null, both, 10],
  ['detect-private-key', null, both, 10],
  ['gitleaks', 'gitleaks git --pre-commit --staged --redact=100 --verbose --no-banner', commit, 10],
  ['gitleaks-history', 'gitleaks git --redact=100 --verbose --no-banner --log-opts="--full-history --diff-merges=first-parent --branches --tags HEAD"', push, 10],
  ['bun-version', 'bun scripts/checks/bun/check_bun_version.ts', both, 10],
  ['node-version', 'bun scripts/checks/node/check_node_version.ts', both, 10],
  ['lockfile', 'sh -c \'test -f bun.lock || { echo "bun.lock is missing" >&2; exit 1; }; exec bun install --frozen-lockfile --dry-run\'', both, 10],
  ['english-only', 'bun scripts/checks/english/check_english_only.ts', both, 10],
  ['english-paths', 'bun scripts/checks/english/check_english_paths.ts', both, 10],
  ['typos-version', 'bun scripts/checks/typos/check_typos_version.ts', both, 10],
  ['typos', 'typos --force-exclude', both, 10],
  ['doc-links', 'bun scripts/checks/doc_links/check_doc_links.ts', both, 10],
  ['accepted-adrs', 'bun scripts/checks/adr/check_accepted_adrs.ts', commit, 10],
  ['unused-code', 'bun run check:unused', both, 10],
  ['architecture', 'bun run check:architecture', both, 10],
  ['test-structure', 'bun scripts/checks/test_structure/check_test_structure.ts', both, 10],
  ['test-naming', 'bun scripts/checks/test_naming/check_test_naming.ts', both, 10],
  ['test-discovery', 'bun scripts/checks/test_discovery/check_test_discovery.ts', both, 10],
  ['boundary-adr', 'bun scripts/checks/adr/check_boundary_adr.ts', commit, 10],
  ['documented-layers', 'bun scripts/checks/layers/check_documented_layers.ts', both, 10],
  ['threshold-baseline', 'bun scripts/checks/thresholds/check_threshold_baseline.ts', commit, 10],
  ['typecheck', 'bun run typecheck', both, 10],
  ['fast-tests', fastTests, commit, 10],
  ['commit-message', 'bun scripts/checks/commit_message/check_commit_message.ts', ['commit-msg'], 10],
  ['pushed-commits', 'bun scripts/checks/pushed/check_pushed_commits.ts', push, 10],
  ['full-suite', 'bun run test:all', push, 10],
];

// A recorded copy of the configuration: it does not judge the hooks, it makes every change to them
// a visible edit here, so a hook cannot be dropped, moved to another stage or regrouped unnoticed.
test('the hooks, their commands, stages and priority groups are exactly the recorded ones', () => {
  assert.deepEqual(hooks.map(hook => [hook.id, hook.entry ?? null, stages(hook), hook.priority]), expected);
});

test('no hook narrows the files it sees beyond the recorded text types and fixer exclusions', () => {
  const allowed = new Set(['id', 'name', 'entry', 'language', 'pass_filenames', 'always_run', 'stages', 'types', 'priority']);
  for (const hook of local) for (const key of Object.keys(hook)) assert.ok(allowed.has(key), hook.id + ' sets ' + key);
  const fixed = '^(ratemify\\.js|tests/fixtures/browser/.*[.]html$)';
  for (const repo of config.repos.filter(repo => repo.repo !== 'local')) {
    for (const hook of repo.hooks) {
      const { id, priority, ...rest } = hook as Hook & { exclude?: string };
      const exclusion = ['trailing-whitespace', 'end-of-file-fixer'].includes(id) ? { exclude: fixed } : {};
      assert.deepEqual(rest, exclusion, id + ' ' + String(priority));
    }
  }
});

test('every rule of a change runs in its own commit hook, and the push check runs them all', async () => {
  const { changeRules } = await import('../../../../scripts/checks/change_rules');
  for (const [id, rule] of Object.entries(changeRules)) {
    const command = byId(id).entry?.replace(/^bun /, '') ?? assert.fail('no command for ' + id);
    const text = readFileSync(join(root, command), 'utf8');
    assert.match(text, new RegExp("changeRules\\['" + id + "'\\]"), command);
    assert.deepEqual(stages(byId(id)), ['pre-commit'], rule.name);
  }
  const staged = commands(join(root, 'scripts/checks')).filter(command => readFileSync(join(root, command), 'utf8').includes('stagedChangeSet('));
  assert.deepEqual(staged.sort((a, b) => a.localeCompare(b)), Object.keys(changeRules).map(id => byId(id).entry!.replace(/^bun /, '')).sort((a, b) => a.localeCompare(b)));
  assert.match(readFileSync(join(root, 'scripts/checks/pushed/pushed_commit.ts'), 'utf8'), /Object\.values\(changeRules\)/);
});

test('the push suite runs Bun and Playwright without rewriting snapshots', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts['test:all'], 'bun run test && bun run test:visual-regression');
  assert.equal(pkg.scripts['test:visual-regression'], 'playwright test --update-snapshots=none');
  assert.equal(pkg.scripts.test, 'bun scripts/testing/runner.ts');
  assert.equal(pkg.scripts['check:architecture'], 'depcruise --config .dependency-cruiser.cjs src scripts tests');
});
