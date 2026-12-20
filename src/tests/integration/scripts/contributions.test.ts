import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, matchesGlob } from 'node:path';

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
  type Job = { permissions: object; if: string; steps: { uses?: string; with?: object; run?: string; if?: string }[] };
  const flow = config('workflows/labels') as { on: { pull_request: object }; permissions: object; jobs: { label: Job } };
  assert.deepEqual(Object.keys(flow.on).sort(), ['pull_request', 'schedule', 'workflow_dispatch']);
  assert.deepEqual(flow.on.pull_request, { branches: ['main'], types: ['opened', 'synchronize', 'reopened'] });
  assert.deepEqual(flow.permissions, {});
  const job = flow.jobs.label;
  assert.match(job.if, /head.repo.id == github.event.repository.id/);
  assert.match(job.if, /user.id != 49699333/);
  assert.deepEqual(job.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.equal(job.steps.length, 2);
  assert.equal(job.steps[0]!.if, "github.event_name != 'pull_request'");
  assert.equal(job.steps[0]!.uses, undefined);
  assert.match(job.steps[1]!.uses!, /^actions\/labeler@[0-9a-f]{40}$/);
  assert.equal(job.steps[1]!.if, "github.event_name == 'pull_request' || steps.pending.outputs.numbers != ''");
  assert.deepEqual(job.steps[1]!.with, { 'sync-labels': true, 'pr-number': '${{ github.event.pull_request.number || steps.pending.outputs.numbers }}' });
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

test('scheduled PR labelling collects only open PR numbers for main across all pages', () => {
  const flow = config('workflows/labels') as { jobs: { label: { steps: { run: string }[] } } };
  const collect = (pages: object[][]) => {
    const script = [
      'set -euo pipefail',
      'gh() { [[ "$*" == "api repos/owner/test/pulls?state=open&base=main --paginate --slurp" ]] || exit 7; echo "$PULLS"; }',
      flow.jobs.label.steps[0]!.run,
    ].join('\n');
    const directory = mkdtempSync(join(tmpdir(), 'ratemify-label-'));
    const output = join(directory, 'output');
    try {
      writeFileSync(output, '');
      const result = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH,
        PULLS: JSON.stringify(pages), GITHUB_OUTPUT: output, GITHUB_REPOSITORY: 'owner/test' } });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, '');
      return readFileSync(output, 'utf8').trim();
    } finally { rmSync(directory, { recursive: true, force: true }); }
  };
  const found = collect([[{ number: 22, title: 'ignore user text' }], [{ number: 35 }, { number: 'invalid' }]]);
  assert.equal(found, 'numbers<<END\n22\n35\nEND');
  assert.equal(collect([[]]), '');
});
