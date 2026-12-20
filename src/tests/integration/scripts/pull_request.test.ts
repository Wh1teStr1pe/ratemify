import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const repo = 'Wh1teStr1pe/ratemify';
const summary = '## Summary\nKeep scores aligned.\n## Motivation\nScores overlap on TV.\n## Changes\nAdjust spacing.';
const evidence = summary + '\n## Verification\nRed before: scores overlapped.\nGreen after: both fit.\n## Related issues';
const normal = { author: '123', branch: 'fix/42/align-scores', title: 'fix(ui): align scores', body: evidence + '\nCloses #42' };

function check(change: Partial<typeof normal> = {}, issue = '42', history = 'fix(ui): align scores', target = repo) {
  const temp = mkdtempSync(join(tmpdir(), 'ratings-pr-'));
  const input = { ...normal, ...change };
  try {
    writeFileSync(join(temp, 'gh'), '#!/bin/sh\ntest "$1" = api && test "$2" = repos/Wh1teStr1pe/ratemify/issues/42 || exit 1\necho "$ISSUE"\n', { mode: 0o755 });
    const run = spawnSync(process.execPath, ['scripts/ci/pull_request.ts'], { encoding: 'utf8', env: {
      ...process.env, PATH: temp + ':' + process.env.PATH, ISSUE: issue, AUTHOR: input.author, HEAD_REPO: target,
      BRANCH: input.branch, TITLE: input.title, BODY: input.body, HISTORY: history,
    } });
    return run.status === 0 ? 'ok' : run.stderr;
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

test('PR policy checks issue identity, links and branch syntax, including forks', () => {
  assert.equal(check(), 'ok');
  assert.equal(check({ body: evidence + '\nRefs #42' }, '42', undefined, 'fork/test'), 'ok');
  for (const branch of ['fix/align-scores', 'fix/42/Upper', 'fix/042/missing', 'fix/0/missing', 'fix/42/two--words', 'other/42/bad']) {
    assert.match(check({ branch }), /branch|issue/i);
  }
  assert.match(check({}, 'PR'), /issue/i);
  assert.match(check({ body: evidence + '\nCloses #421' }), /link/i);
  assert.match(check({ branch: 'fix/43/unknown' }), /issue/i);
});

test('only the verified owner can omit the number and bot-shaped branches grant no privilege', () => {
  const owner = { author: '66954477', branch: 'fix/align-scores', body: evidence.split('## Related issues')[0]! };
  assert.equal(check(owner), 'ok');
  assert.match(check({ ...owner, title: 'fix: no evidence', body: '' }), /Red before/);
  assert.match(check({ ...owner, branch: 'fix/42/align-scores' }), /link/i);
  assert.match(check({ ...owner, branch: 'fix/align--scores' }), /branch/i);
  const bot = { branch: 'dependabot/bun/tool-1.0.1', title: 'chore(deps): bump tool', body: '' };
  assert.match(check(bot, '', 'chore(deps): bump tool'), /branch/i);
  assert.equal(check({ ...bot, author: '49699333' }, '', 'chore(deps): bump tool'), 'ok');
  assert.match(check({ ...bot, author: '49699333' }, '', 'chore(deps): bump tool', 'fork/test'), /branch/i);
});

test('squash cannot drop a feature or breaking change and checks both TDD outcomes', () => {
  assert.match(check({}, '42', 'feat: add scores'), /feat/);
  assert.match(check({}, '42', 'fix!: replace keys'), /breaking/i);
  assert.match(check({}, '42', 'fix: replace keys\n\nBREAKING CHANGE: incompatible'), /breaking/i);
  assert.equal(check({ title: 'fix!: replace keys' }, '42', 'fix!: replace keys'), 'ok');
  assert.match(check({ body: evidence.replace('Green after: both fit.', '') + '\nRefs #42' }), /Green after/);
  assert.match(check({ title: 'random' }), /Conventional/);
});

test('the squash subject cannot conceal version changes or rely on text in a PR description', () => {
  assert.match(check({ body: evidence + '\nCloses #42\nfeat!: copied title' }, '42', 'feat!: breaking'), /breaking/i);
  assert.match(check({ title: 'feat(ci): suppress', body: evidence + '\nRefs #42' }, '42', 'feat: add scores'), /scope/i);
  assert.match(check({ title: 'docs: suppress fix' }), /fix/i);
  assert.match(check({ title: 'fixup! fix: temporary' }), /squash/i);
  assert.match(check({ body: evidence.replace('Red before: scores overlapped.', 'No test: impossible') + '\nRefs #42' }), /Red before/);
  assert.equal(check({ body: evidence + '\nRefs #42\n\nBREAKING CHANGE: invalidates old caches' }, '42', 'feat!: change cache'), 'ok');
});

test('instructions in the template and hidden issue links are not evidence', () => {
  assert.match(check({ body: '<!--\n' + evidence + '\n-->\nRefs #42' }), /Red before/);
  assert.match(check({ body: evidence + '\n<!--\nRefs #42\n-->' }), /Link/);
  assert.equal(check({ body: evidence.replace(/\n/g, '\r\n') + '\r\nRefs #42' }), 'ok');
});

test('a comment cannot assemble a fake issue link or evidence prefix', () => {
  assert.match(check({ body: evidence + '\nCl<!-- -->oses #42' }), /Link/);
  assert.match(check({ body: 'Red be<!-- -->fore: failed\nGreen after: fixed\nRefs #42' }), /Red before/);
});

test('fenced examples cannot satisfy issue or TDD requirements', () => {
  assert.match(check({ body: evidence + '\n~~~\nCloses #42\n~~~' }), /Link/);
  assert.match(check({ body: '```text\n' + evidence + '\n```\nRefs #42' }), /Red before/);
});

test('PRs need visible context and evidence in the correct sections', () => {
  const change = (body: string) => check({ body: body + '\nCloses #42' });
  assert.match(change('Red before: regression.\nGreen after: fixed.'), /Summary/);
  for (const placeholder of ['<!-- reason -->', '~~~\nexample\n~~~', '    indented code', 'TBD', '- [ ]', '...']) {
    assert.match(change(evidence.replace('Scores overlap on TV.', placeholder)), /Motivation/);
  }
  assert.match(change(evidence.replace('## Changes', '## Summary')), /Summary/);
  assert.match(change(evidence.replace('## Changes', '### Changes')), /Changes/);
  assert.match(change(evidence.replace('## Related issues', '## Other')), /Related issues/);
  assert.match(change(evidence.replace('## Related issues', '## Related issues\nSee above\n## Extra')), /Related issues/);
  assert.match(change(evidence.replace('Red before:', 'Tested.\n## Extra\nRed before:')), /Red before/);
  assert.match(change(evidence.replace('scores overlapped.', 'TODO')), /Red before/);
  assert.match(change(evidence.replace('both fit.', '...')), /Green after/);
  assert.equal(change(evidence + '\n\n'), 'ok');
});

test('the checked-in PR template works when filled and rejects untouched instructions', () => {
  const template = readFileSync('.github/pull_request_template.md', 'utf8');
  const docs = (body: string) => check({ title: 'docs: describe scales', body }, '42', 'docs: describe scales');
  assert.match(docs(template + '\nRefs #42'), /Summary/);
  const completed = template.replace('## Summary', '## Summary\nDocument text scales.')
    .replace('## Motivation', '## Motivation\nReaders need to distinguish display and font sizes.')
    .replace('## Changes', '## Changes\nAdd examples.')
    .replace('## Related issues', '## Related issues\nRefs #42');
  assert.match(docs(completed), /Verification/);
  assert.equal(docs(completed.replace('## Verification', '## Verification\nChecked the rendered guide.')), 'ok');
});

test('draft markers, unchecked tasks and the previous template cannot stand in for a description', () => {
  for (const placeholder of ['Explain the user-visible outcome and any compatibility impact.', '- [ ] Describe the issue', 'TODO: explain later', '<!-- blank -->']) {
    assert.match(check({ body: normal.body.replace('Keep scores aligned.', placeholder) }), /Summary/);
  }
  assert.match(check({ body: normal.body.replace('scores overlapped.', 'describe the observed failure.') }), /Red before/);
  assert.match(check({ body: normal.body.replace('both fit.', 'name the checks that passed.') }), /Green after/);
  assert.match(check({ body: normal.body.replace('Closes #42', '<!--\nCloses #42') }), /Link|comment/i);
});
