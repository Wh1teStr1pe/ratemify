import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUnreadableTitles, unreadableCapacity } from '../../../../src/application/session/unreadable_titles';
import { titleId } from '../../../fixtures/builders/media';

test('a title is marked once until it is read again', () => {
  const marks = createUnreadableTitles();
  assert.equal(marks.mark(titleId('1')), true);
  assert.equal(marks.mark(titleId('1')), false);
  marks.readable(titleId('1'));
  assert.equal(marks.has(titleId('1')), false);
  assert.equal(marks.mark(titleId('1')), true);
});

test('marks are bounded and the oldest is forgotten first', () => {
  const marks = createUnreadableTitles(2);
  for (const id of ['1', '2', '3']) marks.mark(titleId(id));
  assert.deepEqual(['1', '2', '3'].map(id => marks.has(titleId(id))), [false, true, true]);
  marks.clear();
  assert.equal(marks.has(titleId('3')), false);
});

test('by default a thousand marks are kept and the next one forgets the oldest', () => {
  const marks = createUnreadableTitles();
  for (let id = 1; id <= 1 + unreadableCapacity; id++) marks.mark(titleId(String(id)));
  assert.deepEqual([unreadableCapacity, marks.has(titleId('1')), marks.has(titleId('2'))], [1000, false, true]);
});
