import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { key, scores } from '../../fixtures/builders/media';
import { createCore } from './core';
import { memoryRepository } from '../../fixtures/fakes/entry_repository';
import { settle } from '../../fixtures/fakes/manual_scheduler';

const commands = ['leave A', 'leave B', 'clear', 'card', 'reply'] as const;
type Command = typeof commands[number];

// A deliberately small oracle. Neither the cache epoch nor the production merge rules
// participate in deciding which subscribers and scores should survive a late reply.
async function exercise(sequence: Command[]) {
  const local = memoryRepository();
  const movie = key('movie', 42);
  const seen: string[] = [];
  let started = 0, aborted = 0;
  let reply!: () => void;
  const app = createCore(local.repository, {
    async fetch(_key, register) {
      started++;
      register?.(() => { aborted++; });
      await new Promise<void>(resolve => { reply = resolve; });
      return { imdb: 8.7, kp: 7.8 };
    },
  }, () => 1000);
  const leaveA = app.refresh(movie, () => seen.push('A'));
  const leaveB = app.refresh(movie, () => seen.push('B'));
  const waiting = new Set(['A', 'B']);
  let pending = true, interrupted = false;
  let expected = scores();
  const delivered: string[] = [];
  await settle(2);
  assert.equal(started, 1);
  for (const command of [...sequence, 'reply'] as const) {
    switch (command) {
      case 'leave A': leaveA(); waiting.delete('A'); break;
      case 'leave B': leaveB(); waiting.delete('B'); break;
      case 'clear':
        waiting.clear();
        expected = scores();
        await app.clear();
        break;
      case 'card':
        await app.observe(movie, scores(9));
        expected = scores(9, expected.kp);
        break;
      case 'reply':
        if (!pending) break;
        pending = false;
        if (!interrupted) {
          delivered.push(...waiting);
          expected = scores(expected.imdb ?? 8.7, 7.8);
        }
        reply();
        break;
    }
    await settle(2);
    if (pending && waiting.size === 0) interrupted = true;
    const disk = local.entries.get('movie:42');
    assert.deepEqual(seen, delivered);
    assert.deepEqual(app.peek(movie), expected);
    assert.deepEqual({ imdb: disk?.imdb ?? null, kp: disk?.kp ?? null }, expected);
    assert.equal(aborted, Number(interrupted));
    assert.equal(started, 1);
  }
  leaveA();
  leaveB();
}

test('two observers, a concurrent card and reset follow the title model at every step', async () => {
  const extended = process.env.RATINGS_EXTENDED === '1';
  const seed = Number(process.env.RATINGS_SEED ?? (extended ? Date.now() % 2147483647 : 421712));
  if (extended) console.log('Replay with RATINGS_EXTENDED=1 RATINGS_SEED=' + seed);
  const sequence = fc.array(fc.constantFrom(...commands), { minLength: 1, maxLength: extended ? 64 : 16 });
  await fc.assert(fc.asyncProperty(sequence, exercise), { seed, numRuns: extended ? 25000 : 2500 });
});
