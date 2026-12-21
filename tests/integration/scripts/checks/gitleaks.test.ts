import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { miseToolVersion } from '../../../../scripts/checks/mise_tools';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const pin = miseToolVersion(readFileSync(join(root, 'mise.toml'), 'utf8'), 'gitleaks');

test('the installed Gitleaks version matches the exact project pin', () => {
  assert.match(pin ?? '', /^\d+\.\d+\.\d+$/);
  const running = spawnSync('gitleaks', ['version'], { cwd: root, encoding: 'utf8' });
  assert.equal(running.status, 0, 'Install the pinned Gitleaks with mise install');
  assert.equal(running.stdout.trim(), pin);
});

// Construct a synthetic token only in the temporary repository.
const token = ['ghp', 'aB7fG8hK9mP2sT4xY6zQ3wR5vJ1cN0dE2uL9'].join('_');

function check(work: (repo: string, git: (...args: string[]) => void, scan: (push: boolean, leaks: boolean) => void) => void) {
  const repo = mkdtempSync(join(tmpdir(), 'ratings-secrets-'));
  const inherited = Object.entries(process.env).filter(([key]) => !/^(GIT_|PRE_COMMIT|PREK_|GITLEAKS_)/.test(key));
  const env = { ...Object.fromEntries(inherited), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    ...(pin && { MISE_GITLEAKS_VERSION: pin }) };
  const run = (command: string, args: string[]) => spawnSync(command, args, { cwd: repo, env, encoding: 'utf8' });
  const git = (...args: string[]) => {
    const result = run('git', args);
    assert.equal(result.status, 0, result.stderr);
  };
  const scan = (push: boolean, leaks: boolean) => {
    const hook = push ? 'gitleaks-history' : 'gitleaks';
    const result = run('prek', ['run', hook, '--hook-stage', push ? 'pre-push' : 'pre-commit', '--all-files']);
    const output = result.stdout + result.stderr;
    assert.ok(!output.includes(token), 'The hook must redact the token');
    assert.equal(result.status, leaks ? 1 : 0, output);
    if (leaks) assert.match(output, /github-pat/, output);
    else assert.match(output, /Passed/, output);
  };
  try {
    git('init', '-q');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    copyFileSync(join(root, '.pre-commit-config.yaml'), join(repo, '.pre-commit-config.yaml'));
    git('add', '.pre-commit-config.yaml');
    work(repo, git, scan);
  } finally { rmSync(repo, { recursive: true, force: true }); }
}

test('the commit hook checks the staged content even if the working file is clean', () => {
  check((repo, git, scan) => {
    const file = join(repo, 'sample.txt');
    writeFileSync(file, 'token=' + token + '\n');
    git('add', 'sample.txt');
    writeFileSync(file, 'clean\n');
    scan(false, true);
    git('add', 'sample.txt');
    writeFileSync(file, 'token=' + token + '\n');
    scan(false, false);
  });
});

test('the push hook catches a secret removed by a later commit on a different local branch', () => {
  check((repo, git, scan) => {
    git('commit', '-qm', 'test: clean start');
    scan(true, false);
    git('branch', 'clean');
    writeFileSync(join(repo, 'sample.txt'), 'token=' + token + '\n');
    git('add', 'sample.txt');
    git('commit', '-qm', 'test: add synthetic credential');
    git('rm', '-q', 'sample.txt');
    git('commit', '-qm', 'test: remove synthetic credential');
    git('switch', '-q', 'clean');
    scan(true, true);
  });
});
