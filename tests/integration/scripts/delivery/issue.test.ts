import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const body = '### Problem\nStale scores\n### Use case\nRevisit a premiere\n### Expected outcome\nFresh scores';
const feature = { title: 'Refresh premieres sooner', body, type: { name: 'Feature' }, labels: [{ name: 'enhancement' }] };
function run(input: unknown) {
  const result = spawnSync(process.execPath, ['scripts/ci/check_issue.ts'], {
    input: JSON.stringify(input), encoding: 'utf8',
  });
  return result.status === 0 ? 'ok' : result.stderr;
}

test('REST payloads must be actual issues with a title, type, matching label and visible body', () => {
  assert.equal(run(feature), 'ok');
  for (const invalid of [null, {}, { ...feature, pull_request: {} }, { ...feature, body: null }, { ...feature, body: '' },
    { ...feature, title: '  ' }, { ...feature, type: null }, { ...feature, type: { name: 'Other' } },
    { ...feature, labels: [] }, { ...feature, labels: [{ name: 'bug' }] }, { ...feature, labels: [null] }]) {
    assert.match(run(invalid), /Invalid issue/);
  }
  assert.equal(run({ ...feature, labels: [...feature.labels, { name: 'performance' }] }), 'ok');
});

test('API submissions respect field order, required answers, nested notes and optional form omissions', () => {
  const check = (text: string) => run({ ...feature, body: text });
  assert.equal(check(body.replace(/\n/g, '\r\n') + '\n### Additional context\n_No response_'), 'ok');
  assert.equal(check(body + '\n#### Example\n- [ ] A new premiere.'), 'ok');
  assert.match(check(body.replace('### Problem', '### Use case').replace('### Use case\nRevisit', '### Problem\nRevisit')), /order/i);
  assert.match(check(body + '\n### Use case\nMore'), /Duplicate/);
  assert.match(check(body + '\n### Other\nExtra'), /unknown/i);
  for (const hidden of ['', 'TODO', '_No response_', '<!-- answer -->', '~~~\nexample\n~~~', '> quote', '    code']) {
    assert.match(check(body.replace('Fresh scores', hidden)), /Expected outcome/);
  }
  assert.match(check(body.replace('### Use case', '#### Use case')), /Use case/);
  assert.doesNotMatch(check(body + '\n### ::warning::sensitive-input'), /sensitive-input/);
});

test('the checked-in forms determine required answers and the exact options accepted by the API checker', () => {
  const yaml = (globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML;
  type Field = { attributes: { label: string; options?: string[] }; validations?: { required?: boolean } };
  for (const file of ['01-bug', '02-feature', '03-task']) {
    const form = yaml.parse(readFileSync('.github/ISSUE_TEMPLATE/' + file + '.yml', 'utf8')) as {
      type: string; labels: string[]; body: Field[];
    };
    const fields = form.body.filter(f => f.validations?.required);
    const answers = fields.map(f => '### ' + f.attributes.label + '\n' + (f.attributes.options?.[0] ?? 'Reported details'));
    const send = (values: string[]) => run({ title: 'Test case', type: { name: form.type },
      labels: form.labels.map(name => ({ name })), body: values.join('\n\n') });
    assert.equal(send(answers), 'ok');
    for (const [index, field] of fields.entries()) {
      const bad = answers.slice();
      if (field.attributes.options) bad[index] = '### ' + field.attributes.label + '\nUnsupported';
      else bad.splice(index, 1);
      assert.match(send(bad), /Invalid issue/);
    }
  }
});

test('preflight accepts request metadata, task lists and subheadings, without accepting malformed JSON', () => {
  assert.equal(run({ ...feature, type: 'Feature', labels: ['enhancement'] }), 'ok');
  const task = '### Problem\nProblem details\n### Goal\nA goal\n### Scope\nIn scope\n### Acceptance criteria\n#### Detail\n- [ ] Verify access.\n### Verification strategy\nCheck it.';
  assert.equal(run({ title: 'Investigate', body: task, type: 'Task', labels: ['technical'] }), 'ok');
  const result = spawnSync(process.execPath, ['scripts/ci/check_issue.ts'], { input: '{ secret', encoding: 'utf8' });
  assert.match(result.stderr, /Invalid issue JSON/);
  assert.doesNotMatch(result.stderr, /secret/);
});

test('missing metadata and non-form top-level sections cannot bypass the issue format', () => {
  assert.match(run({ ...feature, labels: null }), /Invalid issue/);
  assert.match(run({ ...feature, body: body + '\n## Unrelated\nOutside the form.' }), /Invalid issue/);
  assert.match(run({ ...feature, body: 'Notes outside the form.\n' + body }), /Invalid issue/);
  assert.match(run({ ...feature, labels: ['enhancement', 'bug'] }), /Invalid issue/);
});
