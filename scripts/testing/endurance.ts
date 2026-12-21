import { execFileSync } from 'node:child_process';

execFileSync(process.execPath, ['tests/integration/browser/lampa/endurance.ts'], { stdio: 'inherit' });
