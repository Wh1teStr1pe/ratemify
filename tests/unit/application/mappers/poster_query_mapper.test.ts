import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPosterQuery } from '../../../../src/application/mappers/poster_query_mapper';
import { key } from '../../../fixtures/builders/media';

const preferences = { imdb: true, kp: true, enrich: true };

test('a CUB catalog ID is a TMDB ID, a foreign catalog ID is not', () => {
  const input = { type: 'movie', tmdbId: null, catalogId: 7, catalog: 'cub', imdb: null, kp: null } as const;
  assert.deepEqual(toPosterQuery(input, preferences, ['cub', 'tmdb']).media, key('movie', '7'));
  assert.equal(toPosterQuery({ ...input, catalog: 'other' }, preferences, ['cub', 'tmdb']).media, null);
});
