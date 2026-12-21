import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from './core';
import { memoryRepository } from '../../fixtures/fakes/entry_repository';
import { key, scores } from '../../fixtures/builders/media';
import { settle } from '../../fixtures/fakes/manual_scheduler';

test('a borrowed score is local, keyed by canonical title, filtered and subordinate to stored ratings', async () => {
  const memory = memoryRepository();
  const app = createCore(memory.repository, { fetch: async () => assert.fail('unexpected request') }, () => 1);
  const owner = { type: 'tv', tmdbId: '51', catalog: 'foreign', catalogId: 99 } as const;
  const input = { type: 'tv', tmdbId: null, catalogId: 51, catalog: 'tmdb', imdb: null, kp: null,
    inline: { imdb: '7.0', kp: '8.0', owner } } as const;
  const prefs = { imdb: true, kp: true, enrich: false };
  const display = (row: Parameters<typeof app.service.prepare>[0]) => app.service.prepare(row, prefs).preview();
  for (const row of [{ ...input, type: 'movie' as const }, { ...input, catalogId: 52 }, { ...input, catalog: 'foreign' },
    { ...input, inline: { ...input.inline, owner: { ...owner, tmdbId: null } } }]) {
    assert.deepEqual(display(row), scores());
  }
  assert.deepEqual(display(input), scores('7.0', '8.0'));
  assert.deepEqual(app.service.prepare(input, { ...prefs, kp: false }).preview(), scores('7.0'));
  const seen: unknown[] = [];
  const tracking = app.service.prepare(input, prefs).start({ show: scores => seen.push(scores), isCurrent: () => true });
  await settle();
  assert.equal(memory.writes(), 0);
  assert.deepEqual(app.peek(key('tv', 51)), scores());
  await app.observe(key('tv', 51), scores('9.0', '9.1'));
  assert.deepEqual(seen[seen.length - 1], scores('9.0', '9.1'));
  assert.deepEqual(display(input), scores('9.0', '9.1'));
  tracking.dispose();
});
