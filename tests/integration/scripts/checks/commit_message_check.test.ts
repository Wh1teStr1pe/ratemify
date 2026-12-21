import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const command = fileURLToPath(new URL('../../../../scripts/checks/commit_message/check_commit_message.ts', import.meta.url));

// Runs the commit-msg hook command on a message file, as git does.
function check(message: string) {
  const directory = mkdtempSync(join(tmpdir(), 'commit-message-'));
  try {
    const file = join(directory, 'COMMIT_EDITMSG');
    writeFileSync(file, message);
    const result = spawnSync(process.execPath, [command, file], { encoding: 'utf8' });
    return { ok: result.status === 0, output: result.stdout + result.stderr };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

test('the commit-msg hook accepts a conventional, English message with its evidence', () => {
  assert.equal(check('fix: keep scores\n\nRed before: "keeps scores" failed with null.\n').ok, true);
});

test('the commit-msg hook rejects a message and says why', () => {
  const result = check('fix: \u043F\u043E\u0447\u0438\u043D\u0438\u0442\u044C\n');
  assert.equal(result.ok, false);
  assert.match(result.output, /Commit message found 2 problem/);
  assert.match(result.output, /Red before/);
  assert.match(result.output, /English/);
});
