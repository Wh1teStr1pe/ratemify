import { cpSync, mkdirSync, mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createInstrumenter } from 'istanbul-lib-instrument';
import type { FileCoverageData } from 'istanbul-lib-coverage';
import { instrumentationIdentity } from './identity';

// Keep the instrumented build separate from the verified release. Start every run in a new directory.
mkdirSync('.coverage-work', { recursive: true });
const work = mkdtempSync(resolve('.coverage-work', 'run-'));
try {
  const raw = join(work, 'raw');
  const out = resolve('reports/coverage');
  mkdirSync(raw);
  for (const path of ['tests', 'README.md', 'assets', 'site', '.dependency-cruiser.cjs', 'docs', '.github', 'stryker.config.json', 'cliff.toml', 'package.json', 'bun.lock', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
    '.pre-commit-config.yaml', 'mise.toml', 'tsconfig.json', 'tsconfig.core.json', 'tsconfig.tests.json', 'tsconfig.scripts.json']) {
    cpSync(path, join(work, path), { recursive: true });
  }

  const empty: Record<string, FileCoverageData & { hash: string }> = {};
  const instrument = createInstrumenter({ esModules: true, parserPlugins: ['typescript'], compact: false,
    coverageGlobalScope: 'globalThis', coverageGlobalScopeFunc: false });
  const exitHook = `
  import { writeFileSync as saveCounters } from 'node:fs';
  if (!globalThis.__ratingsExit) {
    globalThis.__ratingsExit = true;
    const flush = () => saveCounters(${JSON.stringify(raw)} + '/bun-child-' + process.pid + '.json', JSON.stringify(globalThis.__coverage__));
    process.on('exit', flush);
    process.on('uncaughtException', e => { flush(); console.error(e); process.exit(1); });
  }`;
  for (const root of ['src', 'scripts']) {
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.ts')) continue;
      const name = join(root, file);
      const code = instrument.instrumentSync(readFileSync(name, 'utf8'), name);
      const meta = instrument.lastFileCoverage();
      if (Object.keys(meta.s).length || Object.keys(meta.f).length || Object.keys(meta.b).length) {
        const hash = instrumentationIdentity(code, name);
        empty[name] = { ...meta, hash };
      }
      const destination = join(work, name);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, (root === 'scripts' ? exitHook + '\n' : '') + code);
    }
  }
  writeFileSync(join(raw, 'empty.json'), JSON.stringify(empty));
  writeFileSync(join(work, 'bunfig.toml'), '[test]\npreload = ["./scripts/coverage/preload.ts"]\n');
  const options = { cwd: work, env: { ...process.env, RATINGS_COUNTERS: raw }, stdio: 'inherit' as const };
  execFileSync(process.execPath, ['scripts/build.ts', '--outfile', 'ratemify.js'], options);
  for (const suite of ['unit', 'integration', 'browser']) {
    if (spawnSync(process.execPath, ['scripts/testing/runner.ts', suite], options).status !== 0) process.exitCode = 1;
  }
  if (spawnSync(process.execPath, ['scripts/coverage/report.ts', raw, out], { stdio: 'inherit' }).status !== 0) process.exitCode = 1;
} finally { rmSync(work, { recursive: true, force: true }); }
