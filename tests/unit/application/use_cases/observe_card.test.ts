import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TitleObservations } from '../../../../src/application/session/title_roles';
import { createObserveCard } from '../../../../src/application/use_cases/ratings/observe_card';
import { RatedTitle } from '../../../../src/domain/entities/rated_title';
import { defaultRatingsPolicy } from '../../../../src/domain/value_objects/ratings_policy';
import { key, scores, titleFrom } from '../../../fixtures/builders/media';

const media = key('movie', 1);
const valid = { ticket: () => ({ valid: () => true }) };

function records(stored: RatedTitle) {
  const saved: RatedTitle[] = [];
  const titles: TitleObservations = {
    current: () => undefined,
    acquire: async () => stored, finishRecovery() {}, save: title => { saved.push(title); },
  };
  return { titles, saved };
}

test('a new card score changes the title, saves it and returns its ratings', async () => {
  const { titles, saved } = records(RatedTitle.unseen(media));
  const observe = createObserveCard(titles, valid, { now: () => 100 }, defaultRatingsPolicy);
  assert.deepEqual(await observe(media, scores(8.1)), { imdb: '8.1', kp: null });
  assert.equal(saved.length, 1);
});

test('a repeated card score saves nothing', async () => {
  const { titles, saved } = records(titleFrom(media, { imdb: '8.1', kp: null, expires: 5000, lastCard: { imdb: '8.1', kp: null } }));
  const observe = createObserveCard(titles, valid, { now: () => 100 }, defaultRatingsPolicy);
  assert.deepEqual(await observe(media, scores(8.1)), { imdb: '8.1', kp: null });
  assert.equal(saved.length, 0);
});

test('an observation that outlives a reset returns no scores and saves nothing', async () => {
  const { titles, saved } = records(RatedTitle.unseen(media));
  const observe = createObserveCard(titles, { ticket: () => ({ valid: () => false }) }, { now: () => 100 }, defaultRatingsPolicy);
  assert.deepEqual(await observe(media, scores(8.1)), { imdb: null, kp: null });
  assert.equal(saved.length, 0);
});

test('a title that reached memory while the record was read is the one that observes the card', async () => {
  const stored = RatedTitle.unseen(media);
  const newer = titleFrom(media, { imdb: '7.0', kp: '6.0', expires: 5000 });
  const saved: RatedTitle[] = [];
  const titles: TitleObservations = { current: () => newer, acquire: async () => stored, finishRecovery() {}, save: title => { saved.push(title); } };
  const observe = createObserveCard(titles, valid, { now: () => 100 }, defaultRatingsPolicy);
  assert.deepEqual(await observe(media, scores(8.1)), { imdb: '8.1', kp: '6.0' });
  assert.ok(saved.length === 1 && saved[0] === newer);
});
