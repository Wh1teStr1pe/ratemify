import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { createPreloadRatings } from '../../../src/application/use_cases/ratings/preload_ratings';
import type { TrackDependencies } from '../../../src/application/use_cases/ratings/track_dependencies';
import type { MediaKey } from '../../../src/domain/value_objects/media_key';

// A consumer waiting for a terminal callback must handle refusal explicitly.
function requiresCompletion(media: MediaKey, track: TrackDependencies['refresh'], preload: Parameters<typeof createPreloadRatings>[2]) {
  const consume = () => {};
  // @ts-expect-error Without a refusal path a tracking would stay pending.
  track(media, consume, undefined);
  // @ts-expect-error Without a refusal path a preload worker would wait forever.
  preload(media, consume, () => 'background');
  const noHold: Record<Extract<'hold', keyof typeof preload>, never> = {};
  const noJoin: Record<Extract<'joinRunning', keyof typeof track>, never> = {};
  return { noHold, noJoin };
}

test('the type checker restricts waiting consumers to their own roles and requires refusal handling', () => {
  assert.equal(typeof requiresCompletion, 'function');
});
