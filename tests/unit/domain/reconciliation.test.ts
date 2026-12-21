import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RatedTitle } from '../../../src/domain/entities/rated_title';
import { defaultRatingsPolicy as both, policyFor } from '../../../src/domain/value_objects/ratings_policy';
import { key, scores, titleFrom } from '../../fixtures/builders/media';

const movie = key('movie', 3);
const imdb = policyFor(['imdb']);

test('restoring an empty title seeds coverage from the card and preserves missing-source work', () => {
  const local = RatedTitle.unseen(movie);
  assert.deepEqual(local.snapshot().coverage, []);
  assert.equal(local.snapshot().partialCard, false);
  local.observeCard(scores(7), 10, both);
  const target = RatedTitle.unseen(movie);
  target.reconcile(local.changes()!);
  assert.deepEqual(target.snapshot(), local.snapshot());
  assert.equal(target.lookupVerdict(11, both), 'due');
  const next = RatedTitle.unseen(movie);
  next.observeCard(scores(null, 8), 20, both);
  target.reconcile(next.changes()!);
  assert.equal(target.lookupVerdict(21, both), 'fresh');
  assert.deepEqual(target.ratings, scores(7, 8));
});

test('a late disk result preserves coverage and separates partial cards from incomplete lookups', () => {
  const local = RatedTitle.unseen(movie);
  local.observeCard(scores(7), 10, both);
  for (const partialCard of [true, false] as const) {
    const target = titleFrom(movie, { imdb: '7.0', kp: null, expires: 500, ...(partialCard ? { partialCard } : {}) });
    target.reconcile(local.changes()!);
    assert.equal(target.snapshot().partialCard, partialCard);
    assert.equal(target.snapshot().freshness.expiresAt, 500);
  }
  for (const state of [{ imdb: '7.0', expires: 0 }, { imdb: null, expires: 500 }]) {
    const target = titleFrom(movie, { ...state, kp: null, sources: ['imdb'] });
    target.reconcile(local.changes()!);
    assert.deepEqual(target.snapshot().coverage, ['imdb']);
    assert.equal(target.snapshot().freshness.expiresAt, state.expires);
    assert.equal(target.snapshot().partialCard, false);
  }
  const fresh = RatedTitle.unseen(movie);
  fresh.completeLookup(scores(9), fresh.beginLookup(), 20, imdb);
  const prior = titleFrom(movie, { imdb: '6.0', kp: null, expires: 500, partialCard: true });
  prior.reconcile(fresh.changes()!);
  assert.deepEqual(prior.snapshot().coverage, ['imdb']);
  assert.equal(prior.snapshot().partialCard, false);
});

test('a failed lookup without card evidence cannot seed a recovered title', () => {
  const local = RatedTitle.unseen(movie);
  local.failLookup(1, both);
  const target = titleFrom(movie, { imdb: null, kp: null, expires: 0, sources: ['kp'] });
  target.reconcile(local.changes()!);
  assert.deepEqual(target.snapshot().coverage, ['kp']);
  assert.equal(target.lookupVerdict(2, both), 'backoff');
});

test('recovery keeps the last lookup per source and protects live changes after dispatch', () => {
  const local = RatedTitle.unseen(movie);
  local.observeCard(scores(7, 6), 1, both);
  local.completeLookup(scores(8, 8), local.beginLookup(), 10, both);
  const start = local.beginLookup();
  local.observeCard(scores(null, 5), 11, both);
  local.completeLookup(scores(null, 9), start, 20, both);
  const target = titleFrom(movie, { imdb: '6.5', kp: '7.0', expires: 40 });
  target.reconcile(local.changes()!);
  assert.deepEqual(target.ratings, scores(8, 5));
  assert.deepEqual(target.snapshot().lastCard, scores(7, 5));
});
