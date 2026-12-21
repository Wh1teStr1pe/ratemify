import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('advisory scans block high risk and broken scanner output, with no silent bypass', () => {
  const temp = mkdtempSync(join(tmpdir(), 'ratings-scan-'));
  try {
    writeFileSync(join(temp, 'osv-scanner'), '#!/bin/sh\necho "$PAYLOAD"\nexit "$STATUS"\n', { mode: 0o755 });
    const check = (status: number, content: object) => spawnSync('bash', ['.github/ci/osv.sh'], {
      env: { ...process.env, PATH: temp + ':' + process.env.PATH, PAYLOAD: JSON.stringify(content), STATUS: String(status) },
    }).status;
    const advisory = (severity: string) => ({ results: [{ packages: [{ groups: [{ max_severity: severity }] }] }] });
    assert.equal(check(0, { results: [] }), 0);
    assert.equal(check(1, advisory('6.9')), 0);
    assert.notEqual(check(1, advisory('7.0')), 0);
    assert.notEqual(check(1, advisory('9.9')), 0);
    assert.notEqual(check(2, { results: [] }), 0);
    assert.notEqual(check(1, { results: [] }), 0);
    assert.notEqual(check(0, {}), 0);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('code scanning distinguishes medium from high and rejects missing analysis', () => {
  const temp = mkdtempSync(join(tmpdir(), 'ratings-code-'));
  try {
    const file = join(temp, 'report.sarif');
    function code(report: object) {
      writeFileSync(file, JSON.stringify(report));
      return spawnSync('bash', ['.github/ci/check-sarif.sh', file]).status;
    }
    const finding = (score: string) => ({ runs: [{
      tool: { driver: { rules: [{ id: 'check', properties: { 'security-severity': score } }] } },
      results: [{ ruleId: 'check' }],
    }] });
    assert.equal(code(finding('6.9')), 0);
    assert.notEqual(code(finding('7.0')), 0);
    assert.notEqual(code({ runs: [] }), 0);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
