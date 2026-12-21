import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitMessageProblems } from '../../../scripts/checks/commit_message/commit_message';

const ok = (message: string) => assert.deepEqual(commitMessageProblems(message), [], message);
const rejected = (message: string, reason: RegExp) =>
  assert.match(commitMessageProblems(message).join('\n'), reason, message);

test('the subject follows Conventional Commits', () => {
  for (const subject of ['docs: explain the cache', 'refactor(session)!: split the store', 'build(deps): pin Bun']) ok(subject + '\n');
  for (const subject of ['Update stuff', 'feature: add x', 'docs:missing space', 'fix(Scope): upper case scope']) rejected(subject + '\n', /Conventional Commits/);
});

test('a feature or fix states its red test or why there is none', () => {
  ok('fix: keep scores\n\nRed before: "keeps scores" failed with null.\n');
  ok('feat(cache)!: add a source\n\nNo test: the host offers no observable effect.\n');
  rejected('fix: keep scores\n\nThe cache kept nothing.\n', /Red before/);
  for (const subject of ['feat(cache): add a source', 'fix!: drop a field', 'feat(cache)!: add a source']) rejected(subject + '\n', /Red before/);
  for (const subject of ['test: pin a rule', 'perf: cache the key', 'chore: tidy']) ok(subject + '\n');
  rejected('fix: keep scores\n# Red before: only in a comment\n', /Red before/);
  for (const empty of ['Red before:   ', 'No test: ', 'Red before:']) rejected('fix: keep scores\n\n' + empty + '\n', /Red before/);
});

test('the message starts with its subject, because git keeps comments of a -m message', () => {
  rejected('# not conventional at all\ndocs: explain\n', /starts with a comment/);
  ok('\ndocs: explain\n# Please enter the commit message\n');
});

test('only the subjects git writes itself pass unchecked', () => {
  const merges = ["Merge branch 'main' into feature", "Merge branch 'fix/x' of https://example.com/repo into main", "Merge branches 'a' and 'b'",
    "Merge remote-tracking branch 'origin/main'", "Merge tag 'v1.0'", 'Merge pull request #3 from a/b'];
  for (const subject of merges) assert.deepEqual(commitMessageProblems(subject + '\n', true), [], subject);
  for (const subject of ['Revert "feat: add x"', 'Reapply "fix: keep scores"']) ok(subject + '\n\nThis reverts commit 1a2b3c4d.\n');
  for (const subject of ['fixup! fix: keep scores', 'squash! docs: explain']) ok(subject + '\n');
  for (const subject of [
    'Revert whatever I like', 'Merge everything', 'fixup! anything', 'Reapply it all',
    'Merge branch main into feat: x', "Merge branch 'main' into feat: x", 'Merge pull request #3 from a/b and more',
  ]) rejected(subject + '\n', /Conventional Commits/);
});

test('a merge subject needs a merge, and a revert subject needs the line git writes under it', () => {
  for (const subject of ["Merge branch 'main' into feature", 'Merge pull request #3 from a/b']) rejected(subject + '\n', /Conventional Commits/);
  rejected('Revert "feat: add x"\n\nAnything at all.\n', /Conventional Commits/);
  rejected('Revert "feat: add x"\n\nThis reverts commit nothing.\n', /Conventional Commits/);
});

test('a template marker followed by text is part of the message, as git keeps it with -m', () => {
  rejected('chore: hide\n\n# Please enter the commit message\n\n\u041f\u0440\u0438\u0432\u0435\u0442\n', /Cyrillic at 5:1/);
  rejected('chore: hide\n# ------------------------ >8 ------------------------\n\u041f\u0440\u0438\u0432\u0435\u0442\n', /Cyrillic/);
});

test('the message is English, comment lines included, because git keeps them in a -m message', () => {
  rejected('docs: \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C\n', /English.*1:7/);
  rejected('docs: add a note\n\n# \u043F\u0440\u0438\u0432\u0435\u0442\n', /English.*3:3/);
});

test('the template git appends for an editor is not part of the message', () => {
  const cyrillicPath = '\u0434\u043E\u043A.md';
  ok('docs: explain\n\n# Please enter the commit message for your changes. Lines starting\n# with \'#\' will be ignored.\n#\n# Changes to be committed:\n#\tnew file:   ' + cyrillicPath + '\n');
  ok('docs: explain\n# ------------------------ >8 ------------------------\n# Do not modify or remove the line above.\n+' + cyrillicPath + '\n');
  ok('fix: keep scores\n\nRed before: "keeps" failed.\n# Please enter the commit message\n# Red before: in the template\n');
  rejected('fix: keep scores\n\n# Please enter the commit message\n# Red before: only in the template\n', /Red before/);
});

test('the description starts right after one space, and amend! and CRLF line ends are accepted', () => {
  for (const subject of ['docs:  two spaces', 'docs: ', 'feat(x)!:  spaced']) rejected(subject + '\n', /Conventional Commits/);
  ok('amend! docs: explain the cache\n');
  ok('fix: keep the score\r\n\r\nRed before: the test failed.\r\n');
  ok('docs: explain\r\n# ------------------------ >8 ------------------------\r\n# Do not modify or remove the line above.\r\n+\u0414\u0432\u0430\r\n');
});

test('a generated subject must start the line exactly as git writes it', () => {
  rejected("x Merge branch 'side'\n", /Conventional Commits/);
  for (const subject of [" Merge branch 'side'", "Merge branch 'side' now"]) {
    assert.match(commitMessageProblems(subject + '\n', true).join('\n'), /Conventional Commits/, subject);
  }
  rejected('x Revert "fix: keep"\n\nThis reverts commit 1a2b3c4d.\n', /Conventional Commits/);
  rejected('Revert "fix: keep" now\n\nThis reverts commit 1a2b3c4d.\n', /Conventional Commits/);
});

test('a revert of a merge passes with the two lines git writes under it', () => {
  ok('Revert "Merge branch \'side\'"\n\nThis reverts commit 1a2b3c4d, reversing\nchanges made to 5e6f7a8b.\n');
  rejected('Revert "fix: keep"\n\nThis reverts commit 1a2b3c4d, reversing nothing.\n', /Conventional Commits/);
});
