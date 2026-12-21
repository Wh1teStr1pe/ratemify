import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RatingsSourceError, type RatingsSource } from '../../../../src/application/ports/external/ratings_source';
import { cubRatings, type CubRequest } from '../../../../src/infrastructure/external/cub/ratings_source';
import { key } from '../../../fixtures/builders/media';
import { scriptedSource } from '../../application/core';

const film = key('movie', '42');

// Every implementation answers the same three situations: scores, omitted scores and a failure.
const implementations: Record<string, (answer: 'scores' | 'omitted' | 'failure') => RatingsSource> = {
  CUB: answer => cubRatings({
    domain: () => 'cub.example', apiKey: () => 'key', language: () => 'en',
    createRequest: (): CubRequest => ({
      native(_url, success, failure) {
        if (answer === 'failure') failure();
        else success(answer === 'scores' ? { id: 42, imdb_rating: 8.1, kp_rating: 7 } : { id: 42 });
      },
    }),
  }),
  'test fake': answer => scriptedSource({
    async fetch() {
      if (answer === 'failure') throw new Error('offline');
      return answer === 'scores' ? { imdb: '8.1', kp: '7.0' } : {};
    },
  }),
};

for (const [name, create] of Object.entries(implementations)) {
  test(name + ' returns scores, reports omitted scores as unknown and fails with a typed error', async () => {
    assert.deepEqual(await create('scores').fetch(film), { imdb: '8.1', kp: '7.0' });
    assert.deepEqual(await create('omitted').fetch(film), { imdb: null, kp: null });
    await assert.rejects(create('failure').fetch(film), (error: unknown) =>
      error instanceof RatingsSourceError && error.kind === 'transport' && error.code() === 'ratings_source.transport');
    assert.deepEqual(create('scores').provides, ['imdb', 'kp']);
  });
}

test('CUB rejects a key it cannot put in a URL as not configured, before any request', async () => {
  let requests = 0;
  const source = cubRatings({
    domain: () => 'cub.example', apiKey: () => '\uD800', language: () => 'en',
    createRequest: (): CubRequest => { requests += 1; return { native(_url, success) { success({ id: 42 }); } }; },
  });
  await assert.rejects(source.fetch(film), (error: unknown) =>
    error instanceof RatingsSourceError && error.kind === 'not_configured' && error.code() === 'ratings_source.not_configured');
  assert.equal(requests, 0);
});
