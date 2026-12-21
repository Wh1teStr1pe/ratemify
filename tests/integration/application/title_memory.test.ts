import {engine} from '../../../src/infrastructure/system/query_engine';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTitleMemory, memoryCapacity } from '../../../src/application/session/title_memory';
import { RatedTitle } from '../../../src/domain/entities/rated_title';
import { key, titleId } from '../../fixtures/builders/media';

const title = (id: string) => RatedTitle.unseen(key('movie', id));

test('memory forgets the least recently stored title beyond its capacity', () => {
  const memory = createTitleMemory(engine.records(),2);
  memory.put(titleId('1'), title('1'));
  memory.put(titleId('2'), title('2'));
  memory.put(titleId('1'), title('1'));
  memory.put(titleId('3'), title('3'));
  assert.deepEqual(['1', '2', '3'].map(id => memory.get(titleId(id)) !== undefined), [true, false, true]);
});

test('a held title stays beyond the capacity until every hold is released', () => {
  const memory = createTitleMemory(engine.records(),1);
  memory.put(titleId('1'), title('1'));
  const first = memory.hold(titleId('1'));
  const second = memory.hold(titleId('1'));
  memory.put(titleId('2'), title('2'));
  assert.ok(memory.get(titleId('1')));
  first();
  first();
  memory.put(titleId('3'), title('3'));
  assert.ok(memory.get(titleId('1')));
  second();
  assert.equal(memory.get(titleId('1')), undefined);
});

test('a held title stays held across a cache reset', () => {
  const memory = createTitleMemory(engine.records(),1);
  memory.put(titleId('1'), RatedTitle.unseen(key('movie', '1')));
  memory.hold(titleId('1'));
  memory.clear();
  memory.put(titleId('1'), RatedTitle.unseen(key('movie', '1')));
  memory.put(titleId('2'), RatedTitle.unseen(key('movie', '2')));
  assert.ok(memory.get(titleId('1')));
});

test('by default memory keeps a thousand titles and the next one evicts the oldest', () => {
  const memory = createTitleMemory(engine.records(),);
  for (let id = 1; id <= 1 + memoryCapacity; id++) memory.put(titleId(String(id)), title(String(id)));
  assert.deepEqual([memoryCapacity, memory.get(titleId('1')), memory.get(titleId('2')) !== undefined], [1000, undefined, true]);
});

test('several simultaneous holds can put memory more than one over capacity', () => {
  const memory = createTitleMemory(engine.records(), 1);
  const stops = ['1', '2', '3'].map(id => {
    const stop = memory.hold(titleId(id));
    memory.put(titleId(id), title(id));
    return stop;
  });
  stops[1]!();
  assert.equal(memory.get(titleId('2')), undefined);
  assert.ok(memory.get(titleId('1')));
  stops[0]!();
  stops[2]!();
  assert.ok(memory.get(titleId('3')));
});
