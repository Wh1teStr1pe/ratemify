import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClearRatingsCache } from '../../../../src/application/use_cases/ratings/clear_ratings_cache';

test('a reset starts a new epoch, then stops lists and drops queued lookups, then clears the titles', async () => {
  const steps: string[] = [];
  const clear = createClearRatingsCache(
    { advance: () => { steps.push('epoch'); } },
    { clear: () => { steps.push('queue'); } },
    { clear: async () => { steps.push('titles'); } },
    () => { steps.push('lists'); },
  );
  await clear();
  assert.deepEqual(steps, ['epoch', 'lists', 'queue', 'titles']);
});
