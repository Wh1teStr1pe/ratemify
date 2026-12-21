import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
function history() {
  const cwd = mkdtempSync(join(tmpdir(), 'ratings-release-'));
  const git = (...args: string[]) => {
    const run = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  function commit(message: string) {
    writeFileSync(join(cwd, 'ratemify.js'), message);
    git('add', 'ratemify.js');
    git('commit', '-qm', message);
  }
  function prepare(folder: string) {
    const out = join(cwd, folder);
    const run = spawnSync(process.execPath, ['scripts/release/prepare.ts', cwd, out], { env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    return { tag: run.stdout.trim(), out, read: (file: string) => readFileSync(join(out, file), 'utf8') };
  }
  return { git, commit, prepare, close: () => rmSync(cwd, { force: true, recursive: true }) };
}

test('the first release packages the tested file and derives notes from product commits', () => {
  const repo = history();
  try {
    repo.commit('feat: display ratings');
    repo.commit('fix(checks): detect misspellings');
    repo.commit('docs: explain installation');
    const result = repo.prepare('release');
    assert.equal(result.tag, 'v1.0.0');
    const notes = result.read('notes.md');
    assert.match(notes, /display ratings/i);
    assert.doesNotMatch(notes, /misspellings|explain installation|unreleased/i);
    assert.match(result.read('CHANGELOG.md'), /v1\.0\.0/);
    const bundle = result.read('ratemify.js');
    assert.equal(bundle, 'docs: explain installation');
    assert.equal(result.read('ratemify.js.sha256'), createHash('sha256').update(bundle).digest('hex') + '  ratemify.js\n');
  } finally { repo.close(); }
});

test('docs alone and reruns skip publication, and each SemVer increment uses only new commits', () => {
  const repo = history();
  try {
    repo.commit('feat: original release');
    repo.git('tag', 'v1.0.0');
    assert.equal(repo.prepare('same').tag, '');
    repo.commit('docs: explain setup');
    const skip = repo.prepare('skip');
    assert.equal(skip.tag, '');
    assert.equal(existsSync(join(skip.out, 'notes.md')), false);
    for (const [index, [message, tag]] of ([
      ['fix: repair refresh', 'v1.0.1'],
      ['feat(ui): add score', 'v1.1.0'],
      ['feat!: change data format', 'v2.0.0'],
      ['fix: replace key\n\nBREAKING CHANGE: old keys removed', 'v3.0.0'],
    ] as const).entries()) {
      repo.commit(message);
      const built = repo.prepare('output-' + index);
      assert.equal(built.tag, tag);
      assert.doesNotMatch(built.read('notes.md'), /original release/i);
      assert.match(built.read('CHANGELOG.md'), /original release/i);
      repo.git('tag', tag);
    }
  } finally { repo.close(); }
});
