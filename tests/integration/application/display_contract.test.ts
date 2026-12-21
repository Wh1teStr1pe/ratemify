import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composePosterRatings } from '../../../src/application/composition/compose_poster_ratings';
import { createPosterRatingsService } from '../../../src/application/facade/poster_ratings_service';
import { changedObservation } from '../../../src/application/dto/poster_query';
import { RatingsSourceError } from '../../../src/application/ports/external/ratings_source';
import { RatingsStorageError } from '../../../src/application/ports/repositories/title_repository';
import { RequestError } from '../../../src/application/ports/system/query_engine';
import { engine as queries } from '../../../src/infrastructure/system/query_engine';
import { dispatch } from '../../../src/infrastructure/system/dispatch';
import { engine } from '../../../src/infrastructure/system/machine';
import { signalChannel } from '../../../src/infrastructure/system/signal_channel';
import { key, scores } from '../../fixtures/builders/media';
import { memoryRepository } from '../../fixtures/fakes/entry_repository';
import { manualScheduler } from '../../fixtures/fakes/manual_scheduler';
import { scriptedSource } from './core';

const flags = { imdb: true, kp: true, enrich: false };
const input = { type: 'movie', catalogId: 7, tmdbId: null, catalog: 'cub', voteAverage: 7.5, imdb: 8, kp: null } as const;

test('the public service keeps inline votes local and rejects foreign averages', () => {
  const service = composePosterRatings({
    lifecycle: engine, dispatch, queries, openChannel: signalChannel, repository: memoryRepository().repository,
    source: scriptedSource({ fetch: async () => ({}) }), scheduler: manualScheduler().scheduler,
    clock: { now: () => 1 }, diagnostics: { report() {} }, tmdbCatalogs: ['cub'],
  });
  const plan = service.prepare({ ...input, inline: { imdb: '9', kp: '7.3' } }, flags);
  assert.equal(plan.tmdb, '7.5');
  assert.deepEqual(plan.preview(), { imdb: '8.0', kp: '7.3' });
  assert.equal(service.prepare({ ...input, catalog: 'foreign' }, flags).tmdb, null);
  assert.equal(service.prepare({ ...input, catalog: null }, flags).tmdb, '7.5');
  assert.equal(service.prepare(null, flags).observation, null);
  assert.equal(service.prepare(null, flags, input).observation, input);
  assert.deepEqual(service.prepare(null, flags).preview(), { imdb: null, kp: null });
});

test('a different title with the same vote still records its first observation', () => {
  const query = { media: key('tv', 1), selection: flags, card: scores(8), enrich: false };
  assert.deepEqual(changedObservation(query, { ...query, media: key('movie', 1) }, scores(7)).card, scores(8));
});

test('the facade supplies visible priority for a view without a hint', () => {
  const service = createPosterRatingsService(() => ({
    keeps: () => false, refreshes: false, preview: () => scores(),
    start(view) {
      assert.equal(view.priority?.(), 'visible');
      return { pending: false, redraw() {}, dispose() {} };
    },
  }), async () => {}, () => () => {}, { tmdbCatalogs: ['cub'] });
  service.prepare(input, flags).start({ show() {}, isCurrent: () => true }).dispose();
});

test('failures identify the adapter and the request outcome', () => {
  assert.equal(new RatingsSourceError('timeout').name, 'RatingsSourceError');
  assert.equal(new RatingsStorageError('timeout').name, 'RatingsStorageError');
  assert.equal(new RequestError('cancelled').code(), 'request.cancelled');
});
