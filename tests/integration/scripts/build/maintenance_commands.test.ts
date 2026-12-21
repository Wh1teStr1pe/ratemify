import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

test('maintenance launches only the requested scenario and propagates failure', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'ratings-maintenance-'));
  try {
    const dir = join(cwd, 'tests/integration/browser/lampa');
    mkdirSync(dir, { recursive: true });
    for (const [command, scenario] of [['endurance', 'endurance'], ['smoke', 'live_downloads']] as const) {
      const file = join(dir, scenario + '.ts');
      const run = () => spawnSync(process.execPath, [resolve('scripts/testing/' + command + '.ts')], { cwd, encoding: 'utf8' });
      writeFileSync(file, 'console.log("' + scenario + '");');
      const success = run();
      assert.equal(success.status, 0, success.stderr);
      assert.equal(success.stdout.trim(), scenario);
      writeFileSync(file, 'process.exitCode = 1;');
      assert.equal(run().status, 1);
    }
  } finally { rmSync(cwd, { force: true, recursive: true }); }
});
