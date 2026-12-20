import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { descends } from '../../../../scripts/checks/repository_files';

test('commands fail closed when inputs or required tools are missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tool-failure-'));
  const invoke = (file: string, args: string[] = []) => spawnSync(process.execPath, [resolve('scripts', file + '.ts'), ...args], {
    cwd: dir, encoding: 'utf8', env: { PATH: dir, RATINGS_COUNTERS: process.env.RATINGS_COUNTERS },
  });
  try {
    for (const command of ['build', 'ci/pull_request', 'release/prepare', 'release/site', 'coverage/report', 'checks/commit_message/check_commit_message']) {
      assert.notEqual(invoke(command).status, 0, command);
    }
    copyFileSync('mise.toml', join(dir, 'mise.toml'));
    for (const version of ['node', 'typos']) {
      const result = invoke('checks/' + version + '/check_' + version + '_version');
      assert.equal(result.status, 1);
      writeFileSync(join(dir, version), '#!/bin/sh\necho 0.1.0\n', { mode: 0o755 });
      assert.equal(invoke('checks/' + version + '/check_' + version + '_version').status, 1);
    }
    mkdirSync(join(dir, 'docs/architecture/guides'), { recursive: true });
    writeFileSync(join(dir, 'docs/architecture/guides/layers.md'), '');
    writeFileSync(join(dir, '.dependency-cruiser.cjs'), 'module.exports = {}');
    assert.equal(invoke('checks/layers/check_documented_layers').status, 0);
    writeFileSync(join(dir, '.dependency-cruiser.cjs'), 'module.exports = { forbidden: [{name:"boundary-x",from:{path:"^src/x/"}}]}');
    assert.equal(invoke('checks/layers/check_documented_layers').status, 1);
    for (const invalid of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
      for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
        writeFileSync(join(dir, file), file === invalid ? '*/' : 'safe');
      }
      const result = invoke('build', ['--outfile', join(dir, 'bad.js')]);
      assert.match(result.stderr, /error: Invalid notice/i);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unknown Git references cannot be mistaken for unrelated commits', () => {
  assert.throws(() => descends('does-not-exist', 'HEAD'), /merge-base/);
});

test('the typos installation is valid and even docs proposals need a summary', () => {
  const ok = spawnSync(process.execPath, ['scripts/checks/typos/check_typos_version.ts'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const proposal = spawnSync(process.execPath, ['scripts/ci/pull_request.ts'], { encoding: 'utf8', env: {
    AUTHOR: '66954477', HEAD_REPO: 'Wh1teStr1pe/ratemify', BRANCH: 'docs/info', TITLE: 'docs: info',
    HISTORY: 'docs: info', RATINGS_COUNTERS: process.env.RATINGS_COUNTERS,
  } });
  assert.match(proposal.stderr, /Summary/);
});
