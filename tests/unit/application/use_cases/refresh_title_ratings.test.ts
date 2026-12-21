import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TitleRatings } from '../../../../src/application/dto/title_ratings';
import { RatingsSourceError, type RatingsSource } from '../../../../src/application/ports/external/ratings_source';
import type { DiagnosticEvent } from '../../../../src/application/ports/system/diagnostics';
import type { RefreshSubscriptions } from '../../../../src/application/session/refresh_queue';
import type { TitleRecords } from '../../../../src/application/session/title_roles';
import { createRefreshTitleRatings } from '../../../../src/application/use_cases/ratings/refresh_title_ratings';
import type { RatedTitle } from '../../../../src/domain/entities/rated_title';
import { defaultRatingsPolicy } from '../../../../src/domain/value_objects/ratings_policy';
import { flatten, key, scores, titleFrom } from '../../../fixtures/builders/media';

const media = key('movie', 1);

// A queue that runs each lookup at once for its single listener.
const immediateQueue: RefreshSubscriptions<TitleRatings> = {
  subscribe(_media, listener, run) { void run(() => true).then(listener); return () => {}; },
};

function refreshWith(title: RatedTitle, source: RatingsSource, valid = true, memory: () => RatedTitle | undefined = () => title) {
  const saved: RatedTitle[] = [];
  const events: DiagnosticEvent[] = [];
  const titles: TitleRecords = { current: memory, acquire: async () => title, save: t => { saved.push(t); } };
  const refresh = createRefreshTitleRatings({
    titles, queue: immediateQueue, source, policy: defaultRatingsPolicy, clock: { now: () => 1000 },
    epoch: { ticket: () => ({ valid: () => valid }) }, diagnostics: { report: event => { events.push(event); } },
  });
  const delivered = new Promise<TitleRatings>(resolve => refresh(media, resolve));
  return { delivered, saved, events };
}

const answering = (imdb: number | null, kp: number | null): RatingsSource => ({ provides: ['imdb', 'kp'], fetch: async () => scores(imdb, kp) });

test('a due title is looked up, changed through the entity and saved', async () => {
  const title = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  const { delivered, saved } = refreshWith(title, answering(8.1, 7.5));
  assert.deepEqual(await delivered, { imdb: '8.1', kp: '7.5' });
  assert.deepEqual(saved.map(flatten), [{ imdb: '8.1', kp: '7.5', expires: 1000 + 7 * 86_400_000 }]);
});

test('a fresh title is not looked up', async () => {
  let calls = 0;
  const title = titleFrom(media, { imdb: '7.0', kp: '6.0', expires: 5000 });
  const { delivered, saved } = refreshWith(title, { provides: ['imdb', 'kp'], fetch: async () => { calls++; return scores(); } });
  assert.deepEqual(await delivered, { imdb: '7.0', kp: '6.0' });
  assert.deepEqual([calls, saved.length], [0, 0]);
});

test('a failed lookup is reported with its code and backs off', async () => {
  const title = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  const { delivered, saved, events } = refreshWith(title, { provides: ['imdb', 'kp'], fetch: async () => { throw new RatingsSourceError('timeout'); } });
  assert.deepEqual(await delivered, { imdb: '7.0', kp: null });
  assert.deepEqual(events.map(event => event.code), ['ratings_source.timeout']);
  assert.equal(flatten(saved[0]!).retryAfter, 1000 + 300_000);
});

test('a lookup that outlives a reset changes and saves nothing', async () => {
  const title = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  const { delivered, saved } = refreshWith(title, answering(8.1, 7.5), false);
  assert.deepEqual(await delivered, { imdb: '7.0', kp: null });
  assert.deepEqual([saved.length, title.ratings.imdb], [0, '7.0']);
});

test('the title in memory decides whether a lookup is due, not the stored one', async () => {
  let calls = 0;
  const stored = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  const inMemory = titleFrom(media, { imdb: '7.5', kp: '6.0', expires: 5000 });
  const { delivered } = refreshWith(stored, { provides: ['imdb', 'kp'], fetch: async () => { calls++; return scores(8.1, 7.5); } }, true, () => inMemory);
  assert.deepEqual([await delivered, calls], [{ imdb: '7.5', kp: '6.0' }, 0]);
});

test('a title that reached memory during the lookup is the one completed and saved', async () => {
  const stored = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  const observed = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  let inMemory: RatedTitle | undefined;
  const source: RatingsSource = { provides: ['imdb', 'kp'], fetch: async () => { inMemory = observed; return scores(8.1, 7.5); } };
  const { delivered, saved } = refreshWith(stored, source, true, () => inMemory);
  assert.deepEqual(await delivered, { imdb: '8.1', kp: '7.5' });
  assert.ok(saved.length === 1 && saved[0] === observed);
  assert.equal(stored.ratings.imdb, '7.0');
});

test('a source failure without a code of its own is reported as a failed source', async () => {
  const title = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  const { delivered, events } = refreshWith(title, { provides: ['imdb', 'kp'], fetch: async () => { throw new Error('bug'); } });
  await delivered;
  assert.deepEqual(events, [{ code: 'ratings_source.failed' }]);
});

test('a due lookup that no view waits for any more is not made', async () => {
  let calls = 0;
  const title = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  const titles: TitleRecords = { current: () => title, acquire: async () => title, save: () => {} };
  const refresh = createRefreshTitleRatings({
    titles, source: { provides: ['imdb', 'kp'], fetch: async () => { calls++; return scores(8); } },
    queue: { subscribe(_media, listener, run) { void run(() => false).then(listener); return () => {}; } },
    policy: defaultRatingsPolicy, clock: { now: () => 1000 }, epoch: { ticket: () => ({ valid: () => true }) }, diagnostics: { report: () => {} },
  });
  assert.deepEqual(await new Promise(resolve => refresh(media, resolve)), { imdb: '7.0', kp: null });
  assert.equal(calls, 0);
});

test('a defect while completing a lookup is reported once as a lookup defect and backs off', async () => {
  const title = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  Object.assign(title, { completeLookup() { throw new Error('defect'); } });
  const { delivered, saved, events } = refreshWith(title, answering(8.1, 7.5));
  assert.deepEqual(await delivered, { imdb: '7.0', kp: null });
  assert.deepEqual(events.map(event => event.code), ['ratings_lookup.failed']);
  assert.deepEqual(saved.map(saved => flatten(saved).retryAfter), [1000 + 300_000]);
});

test('a lookup that fails after a reset reports, changes and saves nothing', async () => {
  const title = titleFrom(media, { imdb: '7.0', kp: null, expires: 0 });
  const { delivered, saved, events } = refreshWith(title, { provides: ['imdb', 'kp'], fetch: async () => { throw new RatingsSourceError('timeout'); } }, false);
  assert.deepEqual(await delivered, { imdb: '7.0', kp: null });
  assert.deepEqual([saved.length, events.length], [0, 0]);
});
