import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const repo = 'Wh1teStr1pe/ratemify';
const summary = '## Summary\nKeep scores aligned.\n## Motivation\nScores overlap on TV.\n## Changes\nAdjust spacing.';
const verification = '\n## Verification\nRed before: scores overlapped.\nGreen after: both fit.';
const evidence = summary + '\n## Related issues\nRefs #42' + verification;
const linked = (link: string) => evidence.replace('Refs #42', link);
const validIssue = JSON.stringify({ number: 42, title: 'Update ratings', type: { name: 'Feature' },
  labels: [{ name: 'enhancement' }], body: '### Problem\nOld ratings\n### Use case\nNew release\n### Expected outcome\nFresh scores' });
const normal = { author: '123', branch: 'fix/42/align-scores', title: 'fix(ui): align scores', body: linked('Closes #42') };

function check(change: Partial<typeof normal> = {}, issue = validIssue, history = 'fix(ui): align scores', target = repo) {
  const temp = mkdtempSync(join(tmpdir(), 'ratings-pr-'));
  const input = { ...normal, ...change };
  try {
    writeFileSync(join(temp, 'gh'), '#!/bin/sh\ntest "$1" = api && test "$2" = repos/Wh1teStr1pe/ratemify/issues/42 || exit 1\nprintf "%s" "$ISSUE"\n', { mode: 0o755 });
    const run = spawnSync(process.execPath, ['scripts/ci/pull_request.ts'], { encoding: 'utf8', env: {
      ...process.env, PATH: temp + ':' + process.env.PATH, ISSUE: issue, AUTHOR: input.author, HEAD_REPO: target,
      BRANCH: input.branch, TITLE: input.title, BODY: input.body, HISTORY: history,
    } });
    return run.status === 0 ? 'ok' : run.stderr;
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

test('PR policy checks issue identity, links and branch syntax, including forks', () => {
  assert.equal(check(), 'ok');
  assert.equal(check({ body: evidence }, validIssue, undefined, 'fork/test'), 'ok');
  for (const branch of ['fix/align-scores', 'fix/42/Upper', 'fix/042/missing', 'fix/0/missing', 'fix/42/two--words', 'other/42/bad']) {
    assert.match(check({ branch }), /branch|issue/i);
  }
  assert.match(check({}, 'null'), /issue/i);
  assert.match(check({ body: linked('Closes #421') }), /link/i);
  assert.match(check({ branch: 'fix/43/unknown' }), /issue/i);
});

test('only the verified owner can omit the number and bot-shaped branches grant no privilege', () => {
  const owner = { author: '66954477', branch: 'fix/align-scores', body: summary + verification };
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
  assert.match(check({}, validIssue, 'feat: add scores'), /feat/);
  assert.match(check({}, validIssue, 'fix!: replace keys'), /breaking/i);
  assert.match(check({}, validIssue, 'fix: replace keys\n\nBREAKING CHANGE: incompatible'), /breaking/i);
  assert.equal(check({ title: 'fix!: replace keys' }, validIssue, 'fix!: replace keys'), 'ok');
  assert.match(check({ body: evidence.replace('Green after: both fit.', '') }), /Green after/);
  assert.match(check({ title: 'random' }), /Conventional/);
});

test('the squash subject cannot conceal version changes or rely on text in a PR description', () => {
  assert.match(check({ body: normal.body + '\nfeat!: copied title' }, validIssue, 'feat!: breaking'), /breaking/i);
  assert.match(check({ title: 'feat(ci): suppress', body: evidence }, validIssue, 'feat: add scores'), /scope/i);
  assert.match(check({ title: 'docs: suppress fix' }), /fix/i);
  assert.match(check({ title: 'fixup! fix: temporary' }), /squash/i);
  assert.match(check({ body: evidence.replace('Red before: scores overlapped.', 'No test: impossible') }), /Red before/);
  assert.equal(check({ body: evidence + '\n\nBREAKING CHANGE: invalidates old caches' }, validIssue, 'feat!: change cache'), 'ok');
});

test('instructions in the template and hidden issue links are not evidence', () => {
  assert.match(check({ body: '<!--\n' + evidence + '\n-->\nRefs #42' }), /Red before/);
  assert.match(check({ body: linked('<!--\nRefs #42\n-->') }), /Link/);
  assert.equal(check({ body: evidence.replace(/\n/g, '\r\n') }), 'ok');
});

test('a comment cannot assemble a fake issue link or evidence prefix', () => {
  assert.match(check({ body: linked('Cl<!-- -->oses #42') }), /Link/);
  assert.match(check({ body: 'Red be<!-- -->fore: failed\nGreen after: fixed\nRefs #42' }), /Red before/);
});

test('fenced examples cannot satisfy issue or TDD requirements', () => {
  assert.match(check({ body: linked('~~~\nCloses #42\n~~~') }), /Link/);
  assert.match(check({ body: '```text\n' + evidence + '\n```\nRefs #42' }), /Red before/);
});

test('PRs need visible context and evidence in the correct sections', () => {
  const change = (body: string) => check({ body });
  assert.match(change('Red before: regression.\nGreen after: fixed.'), /Summary/);
  for (const placeholder of ['<!-- reason -->', '~~~\nexample\n~~~', '    indented code', 'TBD', '- [ ]', '...']) {
    assert.match(change(evidence.replace('Scores overlap on TV.', placeholder)), /Motivation/);
  }
  assert.match(change(evidence.replace('## Changes', '## Summary')), /Duplicate/);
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
  const docs = (body: string) => check({ title: 'docs: describe scales', body }, validIssue, 'docs: describe scales');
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
  assert.match(check({ body: evidence.replace('Refs #42', '') + '\n<!--\nCloses #42' }), /Link|comment/i);
});

test('PR sections follow the template even with an owner exception and optional sections', () => {
  const owner = (body: string) => check({ author: '66954477', branch: 'fix/spacing', body });
  const ordered = summary + '\n## Verification\nRed before: overlap.\nGreen after: verified.';
  const extra = '\n## Architecture\nNo new dependencies.\n## Screenshots\nAttached.';
  assert.equal(owner(ordered + extra), 'ok');
  assert.match(owner(ordered.replace('## Summary', '## Changes').replace('## Changes\nAdjust', '## Summary\nAdjust')), /order/i);
  assert.match(owner(ordered + extra + '\n## Compatibility and risks\nChecked.'), /order/i);
  assert.match(check({ body: ordered + '\n## Related issues\nCloses #42' }), /order/i);
  assert.match(owner(ordered + '\n## Typo\nNotes'), /unknown/i);
});

test('a numbered PR must reference a well-formed issue even when API events were skipped', () => {
  assert.match(check({}, '{"number":42,"body":null}'), /Invalid issue/);
  assert.match(check({}, '{"number":42,"pull_request":{}}'), /issue/i);
  assert.match(check({}, '{"number":99}'), /issue/i);
});

test('a top-level heading cannot split the PR template into unrelated documents', () => {
  assert.match(check({ body: normal.body + '\n# Other\nUnrelated text' }), /heading/i);
  assert.equal(check({ body: normal.body + '\n### Follow-up\nReview the existing tests.' }), 'ok');
});
