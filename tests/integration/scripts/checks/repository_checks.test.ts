import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const script = (name: string) => join(root, 'scripts/checks', name);

// Hooks inherit variables such as GIT_INDEX_FILE that point at the repository being committed.
// A fixture repository drops them, or its commands would write into that repository's index.
function fixtureEnv(extra: Readonly<Record<string, string>> = {}): Record<string, string | undefined> {
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'));
  return { ...Object.fromEntries(inherited), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...extra };
}

function run(name: string, args: readonly string[], cwd = root) {
  const env = cwd === root ? process.env : fixtureEnv();
  const result = spawnSync(process.execPath, [script(name), ...args], { cwd, encoding: 'utf8', env });
  return { status: result.status, output: result.stdout + result.stderr };
}

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: fixtureEnv() });
  assert.equal(result.status, 0, result.stderr);
}

// Git exports GIT_INDEX_FILE to the hooks of `git commit -a`, and the fast suite runs in those hooks.
test('a fixture repository leaves the index of the commit that runs the hooks alone', () => {
  const outer = mkdtempSync(join(tmpdir(), 'outer-index-'));
  const repo = mkdtempSync(join(tmpdir(), 'fixture-'));
  const inherited = process.env['GIT_INDEX_FILE'];
  try {
    process.env['GIT_INDEX_FILE'] = join(outer, 'index');
    git(repo, 'init', '-q');
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    git(repo, 'add', 'a.txt');
    assert.equal(existsSync(join(outer, 'index')), false);
  } finally {
    if (inherited === undefined) delete process.env['GIT_INDEX_FILE'];
    else process.env['GIT_INDEX_FILE'] = inherited;
    rmSync(outer, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test('a check fails when git cannot answer instead of finding nothing to check', () => {
  const outside = mkdtempSync(join(tmpdir(), 'no-repository-'));
  try {
    for (const name of ['adr/check_accepted_adrs.ts', 'doc_links/check_doc_links.ts', 'english/check_english_paths.ts', 'thresholds/check_threshold_baseline.ts']) {
      const result = run(name, [], outside);
      assert.notEqual(result.status, 0, name);
      assert.match(result.output, /git .* failed/, name);
    }
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test('the documentation of this repository has no broken links', () => {
  const result = run('doc_links/check_doc_links.ts', []);
  assert.equal(result.status, 0, result.output);
});

test('a staged change to the body of an accepted ADR is rejected, a status change is not', () => {
  const repo = mkdtempSync(join(tmpdir(), 'adr-check-'));
  try {
    git(repo, 'init', '-q');
    mkdirSync(join(repo, 'docs/adr'), { recursive: true });
    const adr = join(repo, 'docs/adr/0001-x.md');
    writeFileSync(adr, '# 0001. X\n\nStatus: Accepted\n\nDecide x.\n');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'docs: add');
    writeFileSync(adr, '# 0001. X\n\nStatus: Accepted, amended by [0002](0002-y.md)\n\nDecide x.\n');
    writeFileSync(join(repo, 'docs/adr/0002-y.md'), '# 0002. Y\n\nStatus: Proposed\n\nReplace ADR 0001.\n');
    git(repo, 'add', '.');
    assert.equal(run('adr/check_accepted_adrs.ts', [], repo).status, 0);
    writeFileSync(adr, '# 0001. X\n\nStatus: Accepted\n\nDecide y.\n');
    git(repo, 'add', '.');
    const rejected = run('adr/check_accepted_adrs.ts', [], repo);
    assert.equal(rejected.status, 1);
    assert.match(rejected.output, /docs\/adr\/0001-x.md.*line 5/s);
    git(repo, 'reset', '-q', '--hard');
    writeFileSync(join(repo, 'docs/adr/0003-z.md'), '# 0003. Z\n\n**Status:** Accepted\n');
    git(repo, 'add', '.');
    assert.match(run('adr/check_accepted_adrs.ts', [], repo).output, /0003-z\.md: the status reads/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('files with Cyrillic text are rejected with their positions', () => {
  const directory = mkdtempSync(join(tmpdir(), 'english-check-'));
  try {
    writeFileSync(join(directory, 'ok.md'), 'English only\n');
    writeFileSync(join(directory, 'bad.md'), 'One\n\u0414\u0432\u0430\n');
    assert.equal(run('english/check_english_only.ts', [join(directory, 'ok.md')]).status, 0);
    const rejected = run('english/check_english_only.ts', [join(directory, 'ok.md'), join(directory, 'bad.md')]);
    assert.equal(rejected.status, 1);
    assert.match(rejected.output, /bad\.md:2:1/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('the running Bun matches the pinned one', () => {
  const result = run('bun/check_bun_version.ts', []);
  assert.equal(result.status, 0, result.output);
});

test('the Bun check also rejects a mise pin that differs from packageManager', () => {
  const directory = mkdtempSync(join(tmpdir(), 'bun-pins-'));
  try {
    const running = process.versions.bun ?? 'unknown';
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ packageManager: 'bun@' + running, engines: { bun: running } }));
    writeFileSync(join(directory, 'mise.toml'), '[tools]\nbun = "' + running + '"\n');
    assert.equal(run('bun/check_bun_version.ts', [], directory).status, 0);
    writeFileSync(join(directory, 'mise.toml'), '[tools]\nbun = "0.0.1"\n');
    const rejected = run('bun/check_bun_version.ts', [], directory);
    assert.equal(rejected.status, 1);
    assert.match(rejected.output, /mise\.toml pins Bun 0\.0\.1/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

function repository(files: Record<string, string>) {
  const repo = mkdtempSync(join(tmpdir(), 'repository-check-'));
  const write = (entries: Record<string, string>) => {
    for (const [path, text] of Object.entries(entries)) {
      mkdirSync(join(repo, path, '..'), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
  };
  git(repo, 'init', '-q');
  write(files);
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'test: start');
  const commit = () => git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'test: next');
  return { repo, commit, stage: (entries: Record<string, string>) => { write(entries); git(repo, 'add', '-A'); } };
}

test('a staged change to the dependency rules without an ADR is rejected', () => {
  const { repo, stage } = repository({ '.dependency-cruiser.cjs': 'module.exports = {};\n' });
  try {
    stage({ '.dependency-cruiser.cjs': 'module.exports = { forbidden: [] };\n' });
    assert.equal(run('adr/check_boundary_adr.ts', [], repo).status, 1);
    stage({ 'docs/adr/0002-boundary.md': '# 0002. Boundary\n' });
    assert.match(run('adr/check_boundary_adr.ts', [], repo).output, /names the import rules/);
    stage({ 'docs/adr/0002-boundary.md': '# 0002. Boundary\n\nThe import rules forbid nothing.\n' });
    assert.equal(run('adr/check_boundary_adr.ts', [], repo).status, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a staged raise of an architecture threshold is rejected, a lower one is not', () => {
  const thresholds = 'tests/integration/architecture/thresholds.ts';
  const { repo, stage } = repository({ [thresholds]: 'export const maxFanOut = 14;\n' });
  try {
    stage({ [thresholds]: 'export const maxFanOut = 13;\n' });
    assert.equal(run('thresholds/check_threshold_baseline.ts', [], repo).status, 0);
    stage({ [thresholds]: 'export const maxFanOut = 15;\n' });
    const raised = run('thresholds/check_threshold_baseline.ts', [], repo);
    assert.equal(raised.status, 1);
    assert.match(raised.output, /maxFanOut: 14 -> 15/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('every layer of this repository is documented in the layer guide', () => {
  const result = run('layers/check_documented_layers.ts', []);
  assert.equal(result.status, 0, result.output);
});

test('removing, renaming or rewriting an accepted ADR in two steps is rejected', () => {
  const adr = 'docs/adr/0001-x.md';
  const { repo, stage, commit } = repository({ [adr]: '# 0001. X\n\nStatus: Accepted\n\nDecide x.\n' });
  try {
    git(repo, 'mv', adr, 'docs/adr/0001-renamed.md');
    assert.match(run('adr/check_accepted_adrs.ts', [], repo).output, /0001-x\.md: an accepted ADR cannot be removed or renamed/);
    git(repo, 'mv', 'docs/adr/0001-renamed.md', adr);
    git(repo, 'rm', '-q', adr);
    assert.equal(run('adr/check_accepted_adrs.ts', [], repo).status, 1);
    git(repo, 'reset', '-q', '--hard');
    stage({ [adr]: '# 0001. X\n\nStatus: Draft\n\nDecide x.\n' });
    assert.equal(run('adr/check_accepted_adrs.ts', [], repo).status, 1);
    stage({ 'docs/adr/0002-y.md': '# 0002. Y\n\nStatus: Proposed\n\nReplace ADR 0001.\n', [adr]: '# 0001. X\n\nStatus: Superseded by [0002](0002-y.md)\n\nDecide x.\n' });
    assert.equal(run('adr/check_accepted_adrs.ts', [], repo).status, 0);
    commit();
    stage({ [adr]: '# 0001. X\n\nStatus: Superseded by [0002](0002-y.md)\n\nDecide y.\n' });
    assert.equal(run('adr/check_accepted_adrs.ts', [], repo).status, 1);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a removed or renamed threshold file counts as removed thresholds', () => {
  const thresholds = 'tests/integration/architecture/thresholds.ts';
  const { repo } = repository({ [thresholds]: 'export const maxFanOut = 14;\n' });
  try {
    git(repo, 'mv', thresholds, 'tests/integration/architecture/limits.ts');
    assert.match(run('thresholds/check_threshold_baseline.ts', [], repo).output, /maxFanOut: removed/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a link must name a tracked file with the exact case', () => {
  const { repo, stage } = repository({ 'ARCHITECTURE.md': '# Architecture\n', 'README.md': '[a](ARCHITECTURE.md)\n' });
  try {
    assert.equal(run('doc_links/check_doc_links.ts', [], repo).status, 0);
    stage({ 'README.md': '[a](architecture.md) [i](ignored.md)\n', '.gitignore': 'ignored.md\n', 'ignored.md': 'x\n' });
    const broken = run('doc_links/check_doc_links.ts', [], repo);
    assert.match(broken.output, /README\.md: architecture\.md/);
    assert.match(broken.output, /README\.md: ignored\.md/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a file that is not UTF-8 and a Cyrillic file name are rejected', () => {
  const directory = mkdtempSync(join(tmpdir(), 'english-check-'));
  try {
    writeFileSync(join(directory, 'legacy.txt'), Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x0a]));
    writeFileSync(join(directory, '\u0438\u043C\u044F.txt'), 'English\n');
    const result = run('english/check_english_only.ts', [join(directory, 'legacy.txt')]);
    assert.match(result.output, /legacy\.txt: not UTF-8/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('the checks report their failures, not only their successes', () => {
  const { repo, stage } = repository({ 'package.json': '{"packageManager":"bun@0.0.1","engines":{"bun":"0.0.1"}}\n', 'mise.toml': '[tools]\nbun = "0.0.1"\n' });
  try {
    const bun = run('bun/check_bun_version.ts', [], repo);
    assert.equal(bun.status, 1);
    assert.match(bun.output, /Bun version found 1 problem/);
    stage({ 'README.md': '[gone](gone.md)\n' });
    assert.equal(run('doc_links/check_doc_links.ts', [], repo).status, 1);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('every tracked path must be free of Cyrillic, binaries and links included', () => {
  const { repo, stage } = repository({ 'docs/readme.md': 'English\n' });
  try {
    assert.equal(run('english/check_english_paths.ts', [], repo).status, 0);
    stage({ 'docs/\u0440\u0443\u0441/readme.md': 'English\n' });
    writeFileSync(join(repo, 'docs/\u0441\u043A\u0440\u0438\u043D.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));
    symlinkSync('readme.md', join(repo, 'docs/\u0441\u0441\u044B\u043B\u043A\u0430'));
    stage({ 'src/\u043C\u043E\u0434\u0443\u043B\u044C.ts': 'export {};\n', '\u0444\u0430\u0439\u043B.txt': 'English\n' });
    git(repo, 'add', '-A');
    const result = run('english/check_english_paths.ts', [], repo);
    assert.equal(result.status, 1);
    assert.match(result.output, /found 5 problem/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a typos other than the pinned one is rejected', () => {
  const directory = mkdtempSync(join(tmpdir(), 'typos-check-'));
  try {
    writeFileSync(join(directory, 'mise.toml'), '[tools]\ntypos = "0.0.1"\n');
    const result = run('typos/check_typos_version.ts', [], directory);
    assert.equal(result.status, 1);
    assert.match(result.output, /mise\.toml pins 0\.0\.1/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('a pushed commit made without the hooks is checked, one made before the check is not', () => {
  const { repo, stage, commit } = repository({ 'README.md': '# Old\n' });
  try {
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'Old style subject');
    stage({ 'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n' });
    commit();
    stage({ 'README.md': '# New\n' });
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Update readme');
    const env = fixtureEnv({ PRE_COMMIT_FROM_REF: '0000000000000000000000000000000000000000', PRE_COMMIT_TO_REF: 'HEAD' });
    const all = spawnSync(process.execPath, [script('pushed/check_pushed_commits.ts')], { cwd: repo, encoding: 'utf8', env });
    assert.equal(all.status, 1);
    assert.match(all.stdout + all.stderr, /found 1 problem[\s\S]*Conventional Commits/);
    const none = spawnSync(process.execPath, [script('pushed/check_pushed_commits.ts')], { cwd: repo, encoding: 'utf8', env: { ...env, PRE_COMMIT_FROM_REF: 'HEAD' } });
    assert.equal(none.status, 0, none.stdout + none.stderr);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a merge subject passes only on a merge commit, in the commit-msg hook and in a push', () => {
  const { repo, stage, commit } = repository({ 'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n' });
  const signed = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false'];
  try {
    const message = join(repo, '.git', 'MSG');
    writeFileSync(message, "Merge branch 'side'\n");
    assert.equal(run('commit_message/check_commit_message.ts', [message], repo).status, 1);
    git(repo, ...signed, 'commit', '-q', '--allow-empty', '-m', "Merge branch 'side'");
    git(repo, 'branch', 'side', 'HEAD~1');
    git(repo, 'checkout', '-q', 'side');
    stage({ 'side.md': 'side\n' });
    commit();
    git(repo, 'checkout', '-q', '-');
    git(repo, ...signed, 'merge', '-q', '--no-ff', '--no-commit', 'side');
    assert.equal(run('commit_message/check_commit_message.ts', [message], repo).status, 0);
    git(repo, ...signed, 'commit', '-q', '--no-edit', '-m', "Merge branch 'side'");
    const env = fixtureEnv({ PRE_COMMIT_FROM_REF: 'HEAD~2', PRE_COMMIT_TO_REF: 'HEAD' });
    const pushed = spawnSync(process.execPath, [script('pushed/check_pushed_commits.ts')], { cwd: repo, encoding: 'utf8', env });
    assert.equal(pushed.status, 1, pushed.stdout + pushed.stderr);
    assert.match(pushed.stdout + pushed.stderr, /found 1 problem/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

// Runs the push check in a fixture repository over a range, as prek passes it.
function pushCheck(repo: string, from: string, to = 'HEAD') {
  const env = fixtureEnv({ PRE_COMMIT_FROM_REF: from, PRE_COMMIT_TO_REF: to });
  const result = spawnSync(process.execPath, [script('pushed/check_pushed_commits.ts')], { cwd: repo, encoding: 'utf8', env });
  return { status: result.status, output: result.stdout + result.stderr };
}

const fixtureCommit = (repo: string, message: string, ...flags: string[]) =>
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', ...flags, '-m', message);

test('deleting the push check and restoring it later exempts neither commit', () => {
  const { repo, stage } = repository({ 'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n' });
  try {
    git(repo, 'rm', '-q', 'scripts/checks/pushed/check_pushed_commits.ts');
    fixtureCommit(repo, 'Remove the check');
    stage({ 'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n' });
    fixtureCommit(repo, 'Restore the check');
    const pushed = pushCheck(repo, 'HEAD~2');
    assert.equal(pushed.status, 1);
    assert.match(pushed.output, /found 2 problem[\s\S]*Conventional Commits[\s\S]*Conventional Commits/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a push checks the commits of every local ref that no remote has', () => {
  const { repo, stage } = repository({ 'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n' });
  try {
    git(repo, 'checkout', '-q', '-b', 'other');
    stage({ 'other.md': 'other\n' });
    fixtureCommit(repo, 'Other branch work');
    git(repo, 'checkout', '-q', '-');
    const pushed = pushCheck(repo, 'HEAD');
    assert.equal(pushed.status, 1);
    assert.match(pushed.output, /found 1 problem[\s\S]*Conventional Commits/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a pushed root commit, a renamed rules file and a multi-line message are read from git', () => {
  const { repo, stage } = repository({ 'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n', '.dependency-cruiser.cjs': 'module.exports = {};\n' });
  try {
    assert.match(pushCheck(repo, '0'.repeat(40)).output, /found 1 problem[\s\S]*ADR/);
    git(repo, 'mv', '.dependency-cruiser.cjs', 'rules.cjs');
    fixtureCommit(repo, 'refactor: move the rules');
    const renamed = pushCheck(repo, 'HEAD~1');
    assert.equal(renamed.status, 1);
    assert.match(renamed.output, /ADR/);
    git(repo, 'reset', '-q', '--hard', 'HEAD~1');
    stage({ 'a.md': 'a\n' });
    fixtureCommit(repo, 'fix: keep\n\nThe body explains.\n\nRed before: the test failed.');
    assert.equal(pushCheck(repo, 'HEAD~1').status, 0, pushCheck(repo, 'HEAD~1').output);
    stage({ 'b.md': 'b\n' });
    fixtureCommit(repo, 'fix: keep more\n\nThe body explains, and the evidence is missing.');
    assert.match(pushCheck(repo, 'HEAD~1').output, /found 1 problem[\s\S]*Red before/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('an accepted status gains only links to ADRs the commit records, and no decision text', () => {
  const adr = 'docs/adr/0001-x.md';
  const { repo, stage } = repository({ [adr]: '# 0001. X\n\nStatus: Accepted\n\nDecide x.\n', 'docs/adr/0005-y.md': '# 0005. Y\n\nStatus: Accepted\n' });
  try {
    stage({ [adr]: '# 0001. X\n\nStatus: Accepted; the delay is now 5 s, see [0005](0005-y.md)\n\nDecide x.\n' });
    assert.match(run('adr/check_accepted_adrs.ts', [], repo).output, /0001-x\.md: line 3 .*only gain/);
    stage({ [adr]: '# 0001. X\n\nStatus: Accepted, amended by [0005](0005-y.md)\n\nDecide x.\n' });
    assert.match(run('adr/check_accepted_adrs.ts', [], repo).output, /0005-y\.md, but the change neither adds nor edits it/);
    stage({ 'docs/adr/0006-z.md': '# 0006. Z\n\nStatus: Accepted\n\nADR 0005 makes ADR 0001 decide y.\n' });
    assert.equal(run('adr/check_accepted_adrs.ts', [], repo).status, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a Node other than the pinned one is rejected, because dependency-cruiser and knip run on it', () => {
  const directory = mkdtempSync(join(tmpdir(), 'node-check-'));
  try {
    writeFileSync(join(directory, 'mise.toml'), '[tools]\nnode = "0.0.1"\n');
    const result = run('node/check_node_version.ts', [], directory);
    assert.equal(result.status, 1);
    assert.match(result.output, /running Node \d+\.\d+\.\d+, but mise\.toml pins 0\.0\.1/);
    // Like the hook, this needs the pinned Node: on a machine without it, install it with mise.
    assert.equal(run('node/check_node_version.ts', [], root).status, 0);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('a pushed rewrite of an accepted ADR and a pushed threshold raise are each rejected against their parent', () => {
  const adr = 'docs/adr/0001-x.md';
  const thresholds = 'tests/integration/architecture/thresholds.ts';
  const { repo, stage } = repository({
    'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n',
    [adr]: '# 0001. X\n\nStatus: Accepted\n\nDecide x.\n',
    [thresholds]: 'export const maxFanOut = 14;\n',
  });
  try {
    stage({ [adr]: '# 0001. X\n\nStatus: Accepted\n\nDecide y.\n' });
    fixtureCommit(repo, 'docs: decide y');
    const rewritten = pushCheck(repo, 'HEAD~1');
    assert.equal(rewritten.status, 1);
    assert.match(rewritten.output, /found 1 problem[\s\S]*0001-x\.md: line 5/);
    git(repo, 'reset', '-q', '--hard', 'HEAD~1');
    stage({ [thresholds]: 'export const maxFanOut = 13;\n' });
    fixtureCommit(repo, 'test: lower the fan-out');
    stage({ [thresholds]: 'export const maxFanOut = 15;\n' });
    fixtureCommit(repo, 'test: allow more fan-out');
    const raised = pushCheck(repo, 'HEAD~2');
    assert.equal(raised.status, 1);
    // Measured against its parent, 13, not against the pushed base, 14.
    assert.match(raised.output, /found 1 problem[\s\S]*maxFanOut: 13 -> 15/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a push over a start git does not have checks every unpushed commit, and a deletion checks none', () => {
  const { repo, stage } = repository({ 'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n' });
  try {
    stage({ 'a.md': 'a\n' });
    fixtureCommit(repo, 'Unconventional subject');
    const unknown = pushCheck(repo, 'f'.repeat(40));
    assert.equal(unknown.status, 1, unknown.output);
    assert.match(unknown.output, /found 1 problem[\s\S]*Conventional Commits/);
    const deleted = pushCheck(repo, 'HEAD', '0'.repeat(40));
    assert.equal(deleted.status, 0, deleted.output);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('a commit made before the push check moved is still checked', () => {
  const { repo, stage } = repository({ 'scripts/checks/check_pushed_commits.ts': '// stand-in\n' });
  try {
    stage({ 'a.md': 'a\n' });
    fixtureCommit(repo, 'Unconventional before the move');
    git(repo, 'checkout', '-q', '-b', 'moved', 'HEAD~1');
    mkdirSync(join(repo, 'scripts/checks/pushed'), { recursive: true });
    git(repo, 'mv', 'scripts/checks/check_pushed_commits.ts', 'scripts/checks/pushed/check_pushed_commits.ts');
    fixtureCommit(repo, 'chore: move the check');
    git(repo, 'checkout', '-q', '-');
    const pushed = pushCheck(repo, '0'.repeat(40));
    assert.equal(pushed.status, 1, pushed.output);
    assert.match(pushed.output, /found 1 problem[\s\S]*Conventional Commits/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('CI checks the event range even after checkout has fetched its tip into origin', () => {
  const { repo, stage } = repository({ 'scripts/checks/pushed/check_pushed_commits.ts': '// stand-in\n' });
  try {
    stage({ 'invalid.md': 'changed\n' });
    fixtureCommit(repo, 'Missing type');
    git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const result = spawnSync(process.execPath, [script('pushed/check_pushed_commits.ts'), '--ci'], {
      cwd: repo, encoding: 'utf8', env: fixtureEnv({ PRE_COMMIT_FROM_REF: 'HEAD~1', PRE_COMMIT_TO_REF: 'HEAD' }),
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /Conventional Commits/);
    assert.equal(pushCheck(repo, 'HEAD~1').status, 0);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('moving thresholds preserves the previous ceiling even during the migration', () => {
  const old = 'src/tests/support/architecture_thresholds.ts';
  const next = 'tests/integration/architecture/thresholds.ts';
  const original = 'export const maxFanOut = 14;';
  const { repo, stage } = repository({ [old]: original });
  try {
    git(repo, 'rm', '-q', old);
    stage({ [next]: original });
    const check = () => run('thresholds/check_threshold_baseline.ts', [], repo);
    assert.equal(check().status, 0);
    stage({ [next]: original.replace('14', '15') });
    assert.match(check().output, /14 -> 15/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('layout hooks reject misplaced, poorly named and unclaimed staged tests', () => {
  const valid = { 'tests/unit/domain/value.test.ts': '', 'tests/integration/browser/visual_regression/icon.pw.ts': '' };
  for (const [hook, file] of [
    ['test_structure', 'src/tests/unit/legacy.test.ts'],
    ['test_naming', 'tests/unit/domain/BadName.test.ts'],
    ['test_discovery', 'tests/fixtures/browser/hidden.test.ts'],
  ] as const) {
    const { repo, stage } = repository(valid);
    try {
      const check = () => run(hook + '/check_' + hook + '.ts', [], repo);
      const clean = check();
      assert.equal(clean.status, 0, clean.output);
      stage({ [file]: '' });
      const result = check();
      assert.equal(result.status, 1);
      assert.ok(result.output.includes(file), result.output);
    } finally { rmSync(repo, { recursive: true, force: true }); }
  }
});

test('only an amended ADR can follow an actual Git test rename without changing its prose', () => {
  const adr = 'docs/adr/0001-tests.md';
  const original = 'Status: Accepted\n\nSee [test](../../src/tests/unit/old.test.ts) and [other](../../src/tests/unit/other.ts).\n';
  const { repo, stage } = repository({ [adr]: original, 'src/tests/unit/old.test.ts': 'export const value = 42;' });
  const check = () => run('adr/check_accepted_adrs.ts', [], repo);
  try {
    mkdirSync(join(repo, 'tests/unit/domain'), { recursive: true });
    git(repo, 'mv', 'src/tests/unit/old.test.ts', 'tests/unit/domain/new.test.ts');
    const moved = original.replace('src/tests/unit/old', 'tests/unit/domain/new');
    stage({ [adr]: moved });
    assert.equal(check().status, 1);
    const amended = moved.replace('Accepted', 'Accepted, amended by [0002](0002-layout.md)');
    stage({ [adr]: amended, 'docs/adr/0002-layout.md': 'Status: Accepted\n\nADR 0002 amends 0001.\n' });
    assert.equal(check().status, 0);
    for (const invalid of [amended.replace('See', 'Allow'), amended.replace('other.ts', 'unrelated.ts'), amended.replace('[test]', '[changed]'),
      amended.replace('new.test.ts', 'elsewhere.test.ts'), amended.replace('0002-layout.md', '0002-wrong.md')]) {
      stage({ [adr]: invalid });
      assert.equal(check().status, 1);
    }
  } finally { rmSync(repo, { recursive: true, force: true }); }
});
