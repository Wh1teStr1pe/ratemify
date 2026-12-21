import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presentPosterBadge } from '../../../src/presentation/lampa/presenters/poster_badge_presenter';

test('a badge lists each available source and score together, with the card average last', () => {
  assert.deepEqual(presentPosterBadge({ imdb: '8.1', kp: '7.9' }, '8.2'), { labels: ['IMDb 8.1', 'KP 7.9', 'TMDB 8.2'] });
  assert.deepEqual(presentPosterBadge({ imdb: '8.1', kp: '7.9' }), { labels: ['IMDb 8.1', 'KP 7.9'] });
  assert.deepEqual(presentPosterBadge({ imdb: null, kp: '7.9' }), { labels: ['KP 7.9'] });
  assert.deepEqual(presentPosterBadge({ imdb: null, kp: null }), { labels: [] });
});

import { presentDetailRatings } from '../../../src/presentation/lampa/presenters/detail_ratings_presenter';

test('posters, feeds and details keep IMDb, KP, TMDB order for every subset', () => {
  for (const imdb of [null, '7.5']) for (const kp of [null, '7.8']) for (const tmdb of [null, '8.2']) {
    const expected = [imdb && 'IMDb 7.5', kp && 'KP 7.8', tmdb && 'TMDB 8.2'].filter((text): text is string => !!text);
    assert.deepEqual(presentPosterBadge({ imdb, kp }, tmdb).labels, expected);
    const blocks = presentDetailRatings({ imdb, kp }, tmdb);
    assert.deepEqual(blocks.map(score => score.name + ' ' + score.value), expected.map(label => label.toUpperCase()));
  }
});
