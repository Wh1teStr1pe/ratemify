import { record } from './record';

// Bun owns this process. Use its suite hook because it may finish without a process exit event.
const { afterAll } = require('bun:test') as { afterAll: (callback: () => void) => void };
afterAll(() => record('bun', (globalThis as typeof globalThis & { __coverage__?: unknown }).__coverage__));
