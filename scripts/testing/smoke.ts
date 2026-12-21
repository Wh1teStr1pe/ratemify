import { execFileSync } from 'node:child_process';

execFileSync(process.execPath, ['tests/integration/browser/lampa/live_downloads.ts'], { stdio: 'inherit' });
