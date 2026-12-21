import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentedPaths, layersFromRules, undocumentedLayers } from '../../../scripts/checks/layers/documented_layers';

test('layers are read from the boundary rules of the dependency configuration', () => {
  const rules = [
    { name: 'boundary-domain-value_objects', from: { path: '^src/domain/value_objects/' } },
    { name: 'boundary-bootstrap', from: { path: '^src/bootstrap\\.ts$' } },
    { name: 'no-import-cycles', from: {} },
  ];
  assert.deepEqual(layersFromRules(rules), ['domain/value_objects']);
});

test('the guide documents paths in code spans, expanding braces and context placeholders', () => {
  const guide = '| `application/ports/{external,system}/` | x |\n| `application/use_cases/<context>/` | y |\n| `bootstrap.ts` | z |';
  assert.deepEqual([...documentedPaths(guide)].sort(), ['application/ports/external', 'application/ports/system', 'application/use_cases', 'bootstrap.ts']);
});

test('every layer must appear in the guide', () => {
  const guide = '| `domain/entities/` |\n| `application/ports/{external,system}/` |';
  assert.deepEqual(undocumentedLayers(['domain/entities', 'application/ports/external', 'application/dto'], guide), ['application/dto']);
});
