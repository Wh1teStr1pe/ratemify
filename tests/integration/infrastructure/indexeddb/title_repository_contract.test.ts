import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { RatingsStorageError, type RatedTitleRepository } from '../../../../src/application/ports/repositories/title_repository';
import type { MediaKey } from '../../../../src/domain/value_objects/media_key';
import { defaultRatingsPolicy } from '../../../../src/domain/value_objects/ratings_policy';
import { indexedDbTitleRepository } from '../../../../src/infrastructure/repositories/indexeddb/indexeddb_title_repository';
import { flatten, titleFrom, type FlatEntry, key } from '../../../fixtures/builders/media';
import { entryRepository, memoryRepository } from '../../../fixtures/fakes/entry_repository';

// Every repository implementation must pass the same contract.
const implementations: Record<string, { working: () => RatedTitleRepository; failing: () => RatedTitleRepository }> = {
  IndexedDB: {
    working: () => indexedDbTitleRepository(new IDBFactory()),
    failing: () => indexedDbTitleRepository(undefined),
  },
  'IndexedDB with a throwing factory': {
    working: () => indexedDbTitleRepository(new IDBFactory()),
    failing: () => indexedDbTitleRepository({ open() { throw new DOMException('denied', 'SecurityError'); } } as unknown as IDBFactory),
  },
  'test fake': {
    working: () => memoryRepository().repository,
    failing: () => entryRepository({
      read() { throw new Error('storage failed'); },
      write() { throw new Error('storage failed'); },
      clear() { throw new Error('storage failed'); },
    }),
  },
};

const film: MediaKey = key('movie', '42');
const series: MediaKey = key('tv', '42');
const full: FlatEntry = { imdb: '8.1', kp: null, expires: 1000, retryAfter: 2000, partialCard: true, lastCard: { imdb: '8.1', kp: null } };
const narrow: FlatEntry = { imdb: '8.1', kp: null, expires: 1000, sources: ['imdb'] };
const unavailable = (error: unknown) =>
  error instanceof RatingsStorageError && error.kind === 'unavailable' && error.code() === 'ratings_storage.unavailable';

for (const [name, { working: create, failing }] of Object.entries(implementations)) {
  test(name + ' stores titles by media key, overwrites them and clears them', async () => {
    const repository = create();
    assert.deepEqual(await repository.find(film), { status: 'absent' });
    await repository.save(titleFrom(film, full));
    const found = await repository.find(film);
    assert.equal(found.status, 'found');
    if (found.status === 'found') assert.deepEqual(flatten(found.title), full);
    assert.deepEqual(await repository.find(series), { status: 'absent' });
    await repository.save(titleFrom(film, { imdb: '8.3', kp: '7.0', expires: 3000 }));
    const replaced = await repository.find(film);
    assert.deepEqual(replaced.status === 'found' && flatten(replaced.title), { imdb: '8.3', kp: '7.0', expires: 3000 });
    await repository.clear();
    assert.deepEqual(await repository.find(film), { status: 'absent' });
  });

  test(name + ' keeps the sources a stored title is complete for', async () => {
    const repository = create();
    await repository.save(titleFrom(film, narrow));
    const found = await repository.find(film);
    assert.deepEqual(found.status === 'found' && found.title.snapshot().coverage, ['imdb']);
  });

  test(name + ' stores the title as it was when save was called', async () => {
    const repository = create();
    const title = titleFrom(film, { imdb: '8.1', kp: null, expires: 1000 });
    const saving = repository.save(title);
    title.failLookup(2000, defaultRatingsPolicy);
    await saving;
    const found = await repository.find(film);
    assert.deepEqual(found.status === 'found' && flatten(found.title), { imdb: '8.1', kp: null, expires: 1000 });
  });

  test(name + ' reports a failed read as unavailable and rejects failed writes and resets', async () => {
    const repository = failing();
    assert.deepEqual(await repository.find(film), { status: 'unavailable' });
    await assert.rejects(repository.save(titleFrom(film, full)), unavailable);
    await assert.rejects(repository.clear(), unavailable);
  });
}
