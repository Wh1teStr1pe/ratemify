import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MediaKey } from '../../../../src/domain/value_objects/media_key';
import { cubRatings, type CubRequest } from '../../../../src/infrastructure/external/cub/ratings_source';

const connection = (createRequest: () => CubRequest) =>
  ({ domain: () => 'cub.example', apiKey: () => 'test', language: () => 'ru', createRequest });
import { scores, key } from '../../../fixtures/builders/media';
import { createCore } from '../../application/core';
import { memoryRepository } from '../../../fixtures/fakes/entry_repository';
import { settle } from '../../../fixtures/fakes/manual_scheduler';
import { entryRepository } from '../../../fixtures/fakes/entry_repository';

test('two posters share a CUB request, the remaining poster receives its result, and a later session reads the cache', async () => {
  const storage = memoryRepository();
  let requests = 0;
  let reply!: (data: unknown) => void;
  let started!: () => void;
  const sending = new Promise<void>(resolve => { started = resolve; });
  const source = cubRatings(connection(() => ({
    native(_url, success) { requests++; reply = success; started(); },
  })));
  const media: MediaKey = key('tv', '42');
  const core = createCore(storage.repository, source, () => 1000);
  let removedUpdates = 0;
  const remove = core.refresh(media, () => removedUpdates++);
  const shown = new Promise<void>(resolve => core.refresh(media, ratings => {
    assert.equal(ratings.imdb, '8.5');
    resolve();
  }));
  await sending;
  remove();
  reply({ id: 42, imdb_rating: 8.5, kp_rating: 7 });
  await shown;
  assert.equal(removedUpdates, 0);
  await settle();
  const next = createCore(storage.repository, source, () => 2000);
  assert.equal((await next.refreshed(media)).kp, '7.0');
  assert.equal(requests, 1);
});

test('returning to a loaded poster can draw the stored scores synchronously', async () => {
  const media: MediaKey = key('movie', '7');
  const storage = memoryRepository({ 'movie:7': { imdb: '7.8', kp: null, expires: 5000 } });
  const core = createCore(storage.repository, { async fetch() { throw new Error('Unexpected request'); } }, () => 1000);
  await core.observe(media, scores());
  assert.equal(core.peek(media).imdb, '7.8');
  await core.clear();
  assert.equal(core.peek(media).imdb, null);
});

test('a plain TMDB redirect from CUB keeps the stale scores that a poster already shows', async () => {
  const storage = memoryRepository({ 'movie:603': { imdb: '8.7', kp: '8.5', expires: 0 } });
  const source = cubRatings(connection(() => ({
    native(_url, success) { success({ id: 603, title: 'The Matrix', vote_average: 8.2 }); },
  })));
  const core = createCore(storage.repository, source, () => 1000);
  const shown = await core.refreshed(key('movie', '603'));
  assert.deepEqual([shown.imdb, shown.kp], ['8.7', '8.5']);
  await settle();
  assert.deepEqual([storage.entries.get('movie:603')?.imdb, storage.entries.get('movie:603')?.kp], ['8.7', '8.5']);
});

test('a card of the CUB catalog is identified by its catalog ID through the facade', async () => {
  const repository = memoryRepository({ 'movie:5': { imdb: '7.5', kp: null, expires: 5000 } });
  const core = createCore(repository.repository, { async fetch() { throw new Error('offline'); } }, () => 0);
  const shown: unknown[] = [];
  core.service.prepare({ type: 'movie', tmdbId: null, catalogId: 5, catalog: 'cub', imdb: null, kp: null }, { imdb: true, kp: true, enrich: false })
    .start({ show: ratings => shown.push(ratings), isCurrent: () => true });
  await settle();
  assert.deepEqual(shown[shown.length - 1], { imdb: '7.5', kp: null });
});

test('the facade passes the pending state of a tracking to the plan', () => {
  const core = createCore(entryRepository(), { async fetch() { return { imdb: 8, kp: 7 }; } }, () => 0);
  const plan = core.service.prepare({ type: 'movie', tmdbId: null, catalogId: 5, catalog: null, imdb: null, kp: null }, { imdb: true, kp: true, enrich: true });
  const tracking = (pending: boolean) => ({ pending, redraw() {}, dispose() {} });
  assert.deepEqual([plan.keeps(tracking(true)), plan.keeps(tracking(false))], [true, false]);
});

test('a host transport exception containing the request URL cannot disclose its key through diagnostics', async () => {
  const source = cubRatings(connection(() => ({
    native(url) { throw new Error('Rejected request ' + url); },
  })));
  const app = createCore(entryRepository(), source, () => 1000);
  await app.refreshed(key('movie', 42));
  assert.deepEqual(app.diagnostics, [{ code: 'ratings_source.transport' }]);
});
