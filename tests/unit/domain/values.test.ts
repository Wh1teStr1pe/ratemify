import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocks, freshUntil, isFresh, isNever, never, retryNotBefore } from '../../../src/domain/value_objects/lifetime';
import { defaultRatingsPolicy, lookupFreshness, policyFor } from '../../../src/domain/value_objects/ratings_policy';
import { mediaKeyFromCatalog as resolveMediaKey, parseMediaKey, mediaKeyId } from '../../../src/domain/value_objects/media_key';
import { hasAllOf, hasSelected, noRatings, perSource, pick } from '../../../src/domain/value_objects/ratings';
import { ratingSources } from '../../../src/domain/value_objects/rating_source';
import { parseScore } from '../../../src/domain/value_objects/score';
import { scores, key } from '../../fixtures/builders/media';

test('a score is a one-decimal value from 1 through 10', () => {
  assert.deepEqual([8, '8,15', ' 7.0 ', '10', 1].map(parseScore), ['8.0', '8.2', '7.0', '10.0', '1.0']);
  for (const raw of [0, 0.9, 10.1, '-5', '8a', '', null, undefined, {}, NaN]) assert.equal(parseScore(raw), null);
});

test('a media key needs a positive decimal TMDB ID and keeps films and series apart', () => {
  assert.equal(mediaKeyId(parseMediaKey('movie', 42)!), 'movie:42');
  assert.notEqual(mediaKeyId(parseMediaKey('tv', '42')!), 'movie:42');
  for (const raw of [0, '042', -1, 4.2, '', null, [42]]) assert.equal(parseMediaKey('movie', raw), null);
});

test('ratings report completeness and the selected sources', () => {
  assert.equal(hasAllOf(scores(8, 7), ['imdb', 'kp']), true);
  assert.equal(hasAllOf(scores(8), ['imdb', 'kp']), false);
  assert.equal(hasAllOf(scores(8), ['imdb']), true);
  assert.equal(hasSelected(scores(8), { imdb: true, kp: false }), true);
  assert.equal(hasSelected(scores(8), { imdb: true, kp: true }), false);
  assert.deepEqual(pick(scores(8, 7), { imdb: false, kp: true }), scores(null, 7));
});

const tmdbCatalogs = ['cub', 'tmdb'];

test('a foreign catalog may supply an explicit TMDB ID but never use its own ID', () => {
  assert.deepEqual(resolveMediaKey({ type: 'tv', tmdbId: 42, catalogId: 99, catalog: 'other' }, tmdbCatalogs), key('tv', '42'));
  assert.equal(resolveMediaKey({ type: 'movie', tmdbId: null, catalogId: 99, catalog: 'other' }, tmdbCatalogs), null);
  for (const catalog of [null, '', 'cub', 'tmdb']) {
    assert.deepEqual(resolveMediaKey({ type: 'movie', tmdbId: null, catalogId: 99, catalog }, tmdbCatalogs), key('movie', '99'));
  }
});

test('a lookup is complete relative to the sources its provider supplies', () => {
  const imdbOnly = policyFor(['imdb']);
  assert.equal(lookupFreshness(imdbOnly, scores(8), 0).expiresAt, imdbOnly.completeLookupMs);
  assert.equal(lookupFreshness(defaultRatingsPolicy, scores(8), 0).expiresAt, defaultRatingsPolicy.incompleteLookupMs);
});

test('scientific and hexadecimal notations are not scores', () => {
  assert.equal(parseScore('1e1'), null);
  assert.equal(parseScore('0x5'), null);
});

test('an explicit TMDB ID of zero does not fall back to the catalog ID', () => {
  assert.equal(resolveMediaKey({ type: 'movie', tmdbId: 0, catalogId: 99, catalog: null }, tmdbCatalogs), null);
});

test('a freshness or retry window exists only for a finite moment and cannot be changed', () => {
  for (const moment of [NaN, Infinity, -Infinity]) assert.deepEqual([freshUntil(moment), retryNotBefore(moment)], [null, null]);
  const freshness = freshUntil(2000)!;
  const retry = retryNotBefore(3000)!;
  assert.deepEqual([freshness.expiresAt, retry.notBefore], [2000, 3000]);
  assert.ok(Object.isFrozen(freshness) && Object.isFrozen(retry) && Object.isFrozen(never));
});

test('never is the zero moment, the only one that counts as never current', () => {
  assert.equal(never.expiresAt, 0);
  assert.deepEqual([never, freshUntil(0)!, freshUntil(-1)!, freshUntil(1)!].map(isNever), [true, true, false, false]);
  assert.deepEqual([isFresh(freshUntil(1001)!, 1000), isFresh(freshUntil(1000)!, 1000)], [true, false]);
  assert.deepEqual([blocks(null, 1000), blocks(retryNotBefore(1001), 1000), blocks(retryNotBefore(1000), 1000)], [false, true, false]);
});

test('shared domain values cannot be changed, so no caller can alter them for another', () => {
  const policy = policyFor(['imdb']);
  for (const [name, value] of Object.entries({
    noRatings, perSource: perSource(() => 1), ratingSources, never, defaultRatingsPolicy, policy, completeWith: policy.completeWith,
    mediaKey: key('movie', 1),
  })) assert.ok(Object.isFrozen(value), name);
  assert.throws(() => { (noRatings as { imdb: unknown }).imdb = '9.9'; }, TypeError);
});

test('a numeric-looking container is rejected before any external coercion', () => {
  assert.equal(parseScore([8]), null);
  assert.equal(parseScore({ toString() { throw Error('host code must never run'); } }), null);
});

test('malformed catalog labels never authorize fallback', () => {
  for (const catalog of [false, 0, NaN, {}, ['cub']]) {
    assert.equal(resolveMediaKey({ type: 'tv', catalog, catalogId: 99, tmdbId: undefined }, tmdbCatalogs), null);
  }
});

test('the first explicit identity wins even when the host changes it during access', () => {
  let reads = 0;
  const input = { type: 'tv' as const, catalog: 'cub', catalogId: 99, get tmdbId() { return ++reads === 1 ? 12 : 42; } };
  assert.deepEqual(resolveMediaKey(input, tmdbCatalogs), key('tv', 12));
  assert.equal(reads, 1);
});
