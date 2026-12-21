import { test } from 'node:test';
import assert from 'node:assert/strict';
import { structureProblems } from '../../../scripts/checks/test_structure/test_structure';
import { namingProblems } from '../../../scripts/checks/test_naming/test_naming';
import { discoveryProblems } from '../../../scripts/checks/test_discovery/test_discovery';
import { suitesFor } from '../../../scripts/testing/suite_registry';

test('each executable path has a single owner, independent of imports', () => {
  const cases = {
    'tests/unit/application/mappers/model.test.ts': 'unit',
    'tests/integration/architecture/types.test.ts': 'architecture',
    'tests/integration/browser/lampa/poster.test.ts': 'browser',
    'tests/integration/browser/site/language.test.ts': 'browser',
    'tests/integration/browser/visual_regression/icon.pw.ts': 'visual-regression',
    'tests/integration/scripts/build/release.test.ts': 'integration',
    'tests/integration/infrastructure/cub/request.test.ts': 'integration',
  };
  for (const [file, suite] of Object.entries(cases)) assert.deepEqual(suitesFor(file), [suite]);
  const files = [...Object.keys(cases), 'README.md', 'tests/fixtures/fakes/scheduler.ts',
    'tests/integration/browser/visual_regression/baselines/linux/icon-12.png'];
  assert.deepEqual(structureProblems(files), []);
  assert.deepEqual(namingProblems(files), []);
  assert.deepEqual(discoveryProblems(files), []);
  assert.equal(discoveryProblems(['tests/unit/domain/key.test.ts'], () => ['unit', 'browser']).length, 1);
});

test('reject obsolete paths, generic names and unknown subdirectories', () => {
  for (const path of ['src/tests/unit/value.test.ts', 'visual/ratings.spec.ts', 'tests/support/core.ts', 'support/core.ts',
    'scripts/ci/utils.ts', 'src/domain/entities/common.ts',
    'tests/unit/domain/helpers/value.test.ts', 'tests/unit/domain/utils.test.ts', 'tests/fixtures/fakes/common.ts',
    'tests/integration/browser/other/search.test.ts', 'tests/integration/unassigned.test.ts',
    'tests/unit/domain/nested/foo.test.ts', 'tests/fixtures/browser/more/index.ts', 'tests/e2e/lampa/not_yet.test.ts']) {
    assert.equal(structureProblems([path]).length, 1, path);
  }
});

test('a test cannot be silently lost or claimed by the wrong runner', () => {
  for (const path of ['tests/unit/domain/BadName.test.ts', 'tests/unit/domain/key.spec.ts', 'tests/unit/domain/key.ts',
    'tests/unit/domain/key-test.ts', 'tests/integration/browser/visual_regression/icon.test.ts',
    'tests/integration/browser/lampa/example.pw.ts', 'tests/unit/domain/check.test.js']) {
    assert.equal(namingProblems([path]).length, 1, path);
  }
  for (const path of ['tests/fixtures/builders/media.test.ts', 'src/domain/example.test.ts',
    'scripts/testing/check.spec.ts', 'tests/unit/domain/value_test.ts', 'tests/unit/domain/score.pw.ts']) {
    assert.equal(discoveryProblems([path]).length, 1, path);
  }
});
