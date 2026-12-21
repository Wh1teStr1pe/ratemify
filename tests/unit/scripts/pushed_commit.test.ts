import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkedCommits, pushedCommitCheck, pushedCommitProblems, pushedRange } from '../../../scripts/checks/pushed/pushed_commit';

const thresholds = 'tests/integration/architecture/thresholds.ts';

// A commit over a map of paths to their text before and after it.
function commit(before: Record<string, string>, after: Record<string, string>, changes: { status: string; path: string }[]) {
  return { changes: () => changes, before: (path: string) => before[path] ?? null, after: (path: string) => after[path] ?? null, filesIn: () => Object.keys(after) };
}

test('a pushed commit is checked like a commit made with the hooks', () => {
  const rules = { [pushedCommitCheck]: '' };
  const raised = commit({ [thresholds]: 'export const maxFanOut = 14;\n' }, { ...rules, [thresholds]: 'export const maxFanOut = 15;\n', '.dependency-cruiser.cjs': '' },
    [{ status: 'M', path: thresholds }, { status: 'M', path: '.dependency-cruiser.cjs' }]);
  const problems = pushedCommitProblems('abc', 'fix: raise\n', raised);
  assert.equal(problems.length, 3);
  assert.ok(problems.every(problem => problem.startsWith('abc: ')));
  assert.match(problems.join('\n'), /Red before[\s\S]*maxFanOut: 14 -> 15[\s\S]*ADR/);
  assert.deepEqual(pushedCommitProblems('abc', 'docs: explain\n', commit({}, rules, [{ status: 'A', path: 'README.md' }])), []);
});

test('only commits that descend from a commit adding the check are checked', () => {
  const history: Record<string, readonly string[]> = { old: [], added: ['old'], removed: ['added', 'old'], restored: ['removed', 'added', 'old'] };
  const descends = (commit: string, ancestor: string) => commit === ancestor || (history[commit] ?? []).includes(ancestor);
  assert.deepEqual(checkedCommits(['old', 'added', 'removed', 'restored'], ['added', 'restored'], descends), ['added', 'removed', 'restored']);
  assert.deepEqual(checkedCommits(['old'], [], descends), []);
});

const known = (commit: string) => commit !== 'f0';

test('the pushed range treats zeros, a missing ref and a commit git does not have as no start', () => {
  const zeros = '0'.repeat(40);
  assert.deepEqual(pushedRange({}, known), { from: null, to: 'HEAD' });
  assert.deepEqual(pushedRange({ PRE_COMMIT_FROM_REF: zeros, PRE_COMMIT_TO_REF: 'b0' }, known), { from: null, to: 'b0' });
  assert.deepEqual(pushedRange({ PRE_COMMIT_FROM_REF: 'a0', PRE_COMMIT_TO_REF: 'b0' }, known), { from: 'a0', to: 'b0' });
  assert.deepEqual(pushedRange({ PRE_COMMIT_FROM_REF: '' }, known), { from: null, to: 'HEAD' });
  assert.deepEqual(pushedRange({ PRE_COMMIT_FROM_REF: 'f0', PRE_COMMIT_TO_REF: 'b0' }, known), { from: null, to: 'b0' });
});

test('a push that deletes a ref has nothing to check', () => {
  const zeros = '0'.repeat(40);
  assert.equal(pushedRange({ PRE_COMMIT_FROM_REF: 'a0', PRE_COMMIT_TO_REF: zeros }, known), null);
});

test('a pushed commit is named by the first twelve characters of its hash', () => {
  const problems = pushedCommitProblems('0123456789abcdef0123', 'Update stuff\n', commit({}, {}, []));
  assert.deepEqual(problems.map(problem => problem.split(': ')[0]), ['0123456789ab']);
});
