import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { createDetailHandoff } from '../../../src/presentation/lampa/controllers/detail_handoff';

const identity = { type: 'tv', catalogId: 7, tmdbId: null, catalog: 'cub' } as const;
const title = { ...identity, imdb: 5, kp: 7, voteAverage: 8.3 };
const sidebar = { ...identity, imdb: null, kp: null, voteAverage: 7 };
const shown = { imdb: '9.0', kp: null };

test('only title identity and displayed scores cross one screen boundary', () => {
  const events = fc.array(fc.constantFrom('show', 'invalid', 'start', 'clear'), { minLength: 1, maxLength: 24 });
  return fc.assert(fc.property(events, sequence => {
    const handoff = createDetailHandoff();
    const history: string[] = [];
    for (const event of sequence) {
      history.push(event);
      switch (event) {
        case 'show': handoff.displayed(title, shown); break;
        case 'invalid': handoff.displayed(null, shown); break;
        case 'clear': handoff.reset(); break;
        case 'start': handoff.advance(); break;
      }
      const expected = history.slice(-2).join('/') === 'show/start'
        ? { ...sidebar, inline: { ...shown, owner: identity } } : sidebar;
      assert.deepEqual(handoff.forSidebar(sidebar), expected);
      assert.equal(handoff.forSidebar(null), null);
    }
  }), { seed: 7251, numRuns: 500 });
});
