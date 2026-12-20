import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';

const yaml = (globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML;
const config = (file: string) => yaml.parse(readFileSync('.github/' + file + '.yml', 'utf8'));
type Field = { id: string; attributes: { label: string; options?: string[] }; validations?: { required?: boolean } };
type Form = { type: string; name: string; labels: string[]; body: Field[] };

test('the issue chooser distinguishes reproduction, product needs and engineering acceptance', () => {
  assert.deepEqual(config('ISSUE_TEMPLATE/config'), { blank_issues_enabled: false });
  const names = new Set<string>();
  for (const [file, type, label, required] of [
    ['01-bug', 'Bug', 'bug', ['summary', 'actual', 'expected', 'steps', 'frequency', 'regression', 'version', 'channel', 'lampa', 'platform', 'cardify']],
    ['02-feature', 'Feature', 'enhancement', ['problem', 'use-case', 'outcome']],
    ['03-task', 'Task', 'technical', ['problem', 'goal', 'scope', 'acceptance', 'verification']],
  ] as const) {
    const form = config('ISSUE_TEMPLATE/' + file) as Form;
    names.add(form.name);
    assert.equal(form.type, type);
    assert.ok(form.labels.includes(label));
    const fields = form.body.filter(field => field.id);
    assert.equal(new Set(fields.map(field => field.id)).size, fields.length);
    assert.equal(new Set(fields.map(field => field.attributes.label)).size, fields.length);
    assert.deepEqual(fields.filter(field => field.validations?.required).map(field => field.id), [...required]);
    for (const field of fields) {
      if (field.attributes.options && field.validations?.required) assert.ok(field.attributes.options.includes('Unknown'));
    }
  }
  assert.equal(names.size, 3);
});

test('PR labelling reads trusted metadata only and synchronizes area labels', () => {
  type Job = { permissions: object; steps: { uses: string; with: object }[] };
  const flow = config('workflows/labels') as { on: object; permissions: object; jobs: { label: Job } };
  assert.deepEqual(flow.on, { pull_request_target: { types: ['opened', 'synchronize', 'reopened'] } });
  assert.deepEqual(flow.permissions, {});
  const job = flow.jobs.label;
  assert.deepEqual(job.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.equal(job.steps.length, 1);
  assert.match(job.steps[0]!.uses, /^actions\/labeler@[0-9a-f]{40}$/);
  assert.deepEqual(job.steps[0]!.with, { 'sync-labels': true });
  const rules = config('labeler') as Record<string, { 'changed-files': { 'any-glob-to-any-file': string[] }[] }[]>;
  const labels = (path: string) => Object.entries(rules).filter(([, groups]) => groups.some(group =>
    group['changed-files'].some(pattern => pattern['any-glob-to-any-file'].some(glob => matchesGlob(path, glob))))).map(([name]) => name);
  for (const [path, area] of Object.entries({
    'src/domain/entities/rated_title.ts': 'ratings', 'src/application/session/title_memory.ts': 'cache',
    'src/infrastructure/external/cub/cub_request.ts': 'network', 'src/infrastructure/external/cub/cub_title_payload.ts': 'cub',
    'src/presentation/lampa/views/badge_view.ts': 'ui', 'src/presentation/lampa/views/cardify_styles.ts': 'cardify',
    'src/presentation/lampa/host/lampa_host.ts': 'lampa', '.github/workflows/delivery.yml': 'ci',
    'docs/delivery.md': 'docs', 'site/i18n/en.json': 'i18n', 'scripts/checks/doc_links/markdown_prose.ts': 'tooling',
  })) assert.ok(labels(path).includes('area: ' + area), path);
  assert.deepEqual(labels('unrelated.txt'), []);
});

test('untouched bug dropdowns disclose uncertainty instead of inventing facts', () => {
  const form = config('ISSUE_TEMPLATE/01-bug') as Form;
  const defaults = form.body.filter(field => field.attributes.options).map(field => {
    const attributes = field.attributes as { options: string[]; default?: number };
    return [field.id, attributes.options[attributes.default ?? 0]];
  });
  assert.deepEqual(defaults, ['frequency', 'regression', 'channel', 'platform', 'cardify'].map(id => [id, 'Unknown']));
});

test('API issue checks run read-only on content and metadata edits, and allow manual verification', () => {
  type Workflow = { permissions: object; on: { issues: { types: string[] }; workflow_dispatch: unknown } };
  const flow = config('workflows/issues') as Workflow;
  assert.deepEqual(flow.permissions, { contents: 'read', issues: 'read' });
  assert.ok(flow.on.workflow_dispatch);
  for (const change of ['opened', 'edited', 'reopened', 'typed', 'untyped', 'labeled', 'unlabeled']) {
    assert.ok(flow.on.issues.types.includes(change));
  }
});
