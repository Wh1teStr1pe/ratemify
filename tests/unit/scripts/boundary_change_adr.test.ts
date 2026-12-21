import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundaryChangeWithoutAdr } from '../../../scripts/checks/adr/boundary_change_adr';

interface Change { status: string; path: string; previous?: string }
const modified = (path: string): Change => ({ status: 'M', path });
const recordText = '# 0028. Boundary\n\nStatus: Proposed\n\nThe import rules let x depend on y.\n';

// A change over its file changes; every ADR it writes holds `text`.
function check(changes: Change[], text = recordText) {
  return boundaryChangeWithoutAdr({ changes: () => changes, before: () => null, after: () => text, filesIn: () => [] });
}

test('a change to the dependency rules needs an ADR in the same commit', () => {
  assert.match(check([modified('.dependency-cruiser.cjs'), modified('src/x.ts')]) ?? '', /ADR/);
  assert.equal(check([modified('.dependency-cruiser.cjs'), { status: 'A', path: 'docs/adr/0028-new-boundary.md' }]), null);
  assert.equal(check([modified('src/x.ts'), modified('docs/adr/README.md')]), null);
  assert.match(check([modified('.dependency-cruiser.cjs'), modified('docs/adr/README.md')]) ?? '', /ADR/);
});

test('deleting an ADR does not record a boundary change', () => {
  assert.match(check([modified('.dependency-cruiser.cjs'), { status: 'D', path: 'docs/adr/0028-old.md' }]) ?? '', /ADR/);
  assert.match(check([{ status: 'D', path: '.dependency-cruiser.cjs' }]) ?? '', /ADR/);
  assert.match(check([{ status: 'R', path: 'rules.cjs', previous: '.dependency-cruiser.cjs' }]) ?? '', /ADR/);
});

test('the ADR that records a boundary change names the import rules or dependency-cruiser', () => {
  const rules = modified('.dependency-cruiser.cjs');
  const adr = modified('docs/adr/0028-new-boundary.md');
  assert.match(check([rules, adr], '# 0028. Typo\n\nStatus: Proposed\n\nFix a typo.\n') ?? '', /names the import rules/);
  assert.equal(check([rules, adr], '# 0028. Tool\n\nStatus: Proposed\n\nUpgrade Dependency-Cruiser.\n'), null);
});

test('the ADR names the import rules in what the change writes, not in text it already had', () => {
  const before = '# 0028. Boundary\n\nStatus: Accepted\n\nThe import rules let x depend on y.\n';
  const set = (after: string) => boundaryChangeWithoutAdr({
    changes: () => [modified('.dependency-cruiser.cjs'), modified('docs/adr/0028-boundary.md')],
    before: path => path === 'docs/adr/0028-boundary.md' ? before : null, after: () => after, filesIn: () => [] });
  assert.match(set(before.replace('Status: Accepted', 'Status: Accepted, amended by [0031](0031-x.md)')) ?? '', /names the import rules/);
  assert.equal(set(before + '\nThe import rules now let z depend on y.\n'), null);
});

test('a status link to an ADR whose file name mentions the tool does not record a boundary change', () => {
  const before = '# 0028. Boundary\n\nStatus: Accepted\n\nKeep x.\n';
  const result = boundaryChangeWithoutAdr({
    changes: () => [modified('.dependency-cruiser.cjs'), modified('docs/adr/0028-boundary.md')],
    before: path => path === 'docs/adr/0028-boundary.md' ? before : null,
    after: () => before.replace('Status: Accepted', 'Status: Accepted, amended by [0040](0040-dependency-cruiser-x.md)'), filesIn: () => [] });
  assert.match(result ?? '', /names the import rules/);
});
