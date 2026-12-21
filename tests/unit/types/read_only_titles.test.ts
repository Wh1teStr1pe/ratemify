import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TitleLookup } from '../../../src/application/session/title_roles';

type Readable = NonNullable<ReturnType<TitleLookup['peek']>>;
type WriteMethods = Extract<'failLookup' | 'observeCard' | 'completeLookup' | 'reconcile', keyof Readable>;

test('the type checker keeps a reader of titles away from their transitions', () => {
  const exposed: Record<WriteMethods, never> = {};
  assert.deepEqual(exposed, {});
});
