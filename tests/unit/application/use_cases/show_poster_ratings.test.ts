import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShowPosterRatings } from '../../../../src/application/use_cases/ratings/show_poster_ratings';
import { scores, titleFrom, key } from '../../../fixtures/builders/media';

const media = key('movie', '1');
const all = { imdb: true, kp: true };

test('a view shows card scores over the remembered title, limited to the enabled sources', () => {
  const title = titleFrom(media, { imdb: '8.4', kp: '7.5', expires: 5000, lastCard: { imdb: '8.1', kp: null } });
  const show = createShowPosterRatings({ peek: () => title });
  assert.deepEqual(show({ media, card: scores(8.1, 7.6), selection: all, enrich: true }), { imdb: '8.4', kp: '7.6' });
  assert.deepEqual(show({ media, card: scores(), selection: { imdb: false, kp: true }, enrich: true }), { imdb: null, kp: '7.5' });
});

test('without a remembered title or a media key a view shows the card scores', () => {
  const show = createShowPosterRatings({ peek: () => undefined });
  assert.deepEqual(show({ media, card: scores(8.1), selection: all, enrich: true }), { imdb: '8.1', kp: null });
  assert.deepEqual(show({ media: null, card: scores(null, 6.5), selection: all, enrich: true }), { imdb: null, kp: '6.5' });
});
