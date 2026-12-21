import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCard } from '../../../src/presentation/lampa/host/read_card';

test('a card maps its catalog, IDs and scores without deciding which ID is a TMDB ID', () => {
  assert.deepEqual(readCard({ source: 'other', id: 99, tmdb_id: 42, media_type: 'tv', imdb_rating: 8 }),
    { type: 'tv', tmdbId: 42, catalogId: 99, catalog: 'other', imdb: 8, kp: null, voteAverage: null });
  assert.equal(readCard({ media_type: 'person', id: 42 }), null);
});

test('a season card must not use the season ID as the series TMDB ID', () => {
  assert.equal(readCard({ id: 42, name: 'Specials', season_number: 0, air_date: '2020-03-01' }), null);
});

test('a cast card without a photo or media type cannot look up a series by the person ID', () => {
  assert.equal(readCard({ id: 42, name: 'Cast member', character: 'Lead', profile_path: null }), null);
});

test('a card without a media type but with a series field is a series', () => {
  assert.equal(readCard({ id: 5, name: 'Show' })?.type, 'tv');
  assert.equal(readCard({ id: 5, first_air_date: '2020-01-01' })?.type, 'tv');
  assert.equal(readCard({ id: 5, title: 'Film' })?.type, 'movie');
});

test('a person known for a department and an episode have no title ratings', () => {
  assert.equal(readCard({ id: 42, name: 'Actor', known_for_department: 'Acting' }), null);
  assert.equal(readCard({ id: 42, name: 'Pilot', episode_number: 1 }), null);
});

test('a card with only an original series name is a series', () => {
  assert.equal(readCard({ id: 5, original_name: 'Show' })?.type, 'tv');
});

test('only an object is a card, and a missing catalog is null', () => {
  for (const raw of [null, undefined, 42, 'card', true]) assert.equal(readCard(raw), null, String(raw));
  assert.deepEqual(readCard({ id: 7, title: 'Film' }), { type: 'movie', tmdbId: null, catalogId: 7, catalog: null, imdb: null, kp: null, voteAverage: null });
  assert.equal(readCard({ id: 7, title: 'Film', source: 5 })?.catalog, '5');
});

test('a photo marks a person whatever the media type, and an empty season or episode number does not', () => {
  assert.equal(readCard({ id: 7, media_type: 'movie', profile_path: '/face.jpg' }), null);
  assert.equal(readCard({ id: 7, title: 'Film', episode_number: null })?.type, 'movie');
  assert.equal(readCard({ id: 7, title: 'Film', season_number: null })?.type, 'movie');
  assert.equal(readCard({ id: 7, title: 'Film', episode_number: 0 }), null);
});

test('IDs and scores keep numbers and strings and drop every other kind of value', () => {
  const cases: [unknown, string | number | null][] = [[7, 7], ['tt1', 'tt1'], [null, null], [{ id: 1 }, null], [true, null], [undefined, null]];
  for (const [value, expected] of cases) {
    const card = readCard({ title: 'Film', id: value, tmdb_id: value, imdb_rating: value, kp_rating: value, vote_average: value });
    assert.deepEqual([card?.catalogId, card?.tmdbId, card?.imdb, card?.kp, card?.voteAverage],
      [expected, expected, expected, expected, expected], String(value));
  }
});

test('invalid catalog provenance cannot silently turn another catalog ID into a TMDB ID', () => {
  assert.equal(readCard({ id: 17, tmdb_id: { id: 42 } }), null);
  assert.equal(readCard({ id: 17, source: { toString: 0 } }), null);
});
