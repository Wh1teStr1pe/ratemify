import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RatingsStorageError } from '../../../../src/application/ports/repositories/title_repository';
import { diagnosticFor } from '../../../../src/application/session/diagnostic_events';

test('a typed failure keeps its code and cause, any other failure takes the fallback code', () => {
  assert.deepEqual(diagnosticFor(new RatingsStorageError('aborted', new Error('tx')), 'fallback'), { code: 'ratings_storage.aborted', detail: 'tx' });
  assert.deepEqual(diagnosticFor(new Error('other'), 'fallback'), { code: 'fallback' });
});
