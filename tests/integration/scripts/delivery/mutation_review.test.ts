import { databaseVersionAfterUpgrades } from '../../../../src/infrastructure/repositories/indexeddb/schema/ratings_v1';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';

const root = 'src/infrastructure/external/cub/';
const admission = '  if (!register) return;';
const header = "        if (typeof read === 'function') return Reflect.apply(read, response, ['Retry-After']);";

function guard(source: string, expression: string) {
  const column = source.indexOf(expression) + 1;
  const location = { start: { line: 1, column }, end: { line: 1, column: column + expression.length } };
  const mutants = ['true', 'false'].map(replacement => ({
    mutatorName: 'ConditionalExpression', status: 'Survived', replacement, location,
  }));
  return { source, mutants };
}

function review(files: object) {
  const run = spawnSync('jq', ['-e', '--slurpfile', 'rules', '.github/ci/reviewed-mutants.json', '-f', '.github/ci/mutation-review.jq'], {
    input: JSON.stringify({ files }), encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout) as { equivalent: { replacement: string }[]; pending: object[] };
}

test('CUB review exempts one replacement per guard and keeps the opposite changes visible', () => {
  const result = review({
    [root + 'cancellation.ts']: guard(admission, '!register'),
    [root + 'cub_request.ts']: guard(header, "typeof read === 'function'"),
  });
  assert.deepEqual(result.equivalent.map(item => item.replacement), ['false', 'true']);
  assert.equal(result.pending.length, 2);
});

test('other files, changed statements, different operators and locations stay in review', () => {
  const file = root + 'cancellation.ts';
  const position = guard(admission, 'register');
  const changed = guard(admission, '!register');
  changed.mutants[1]!.mutatorName = 'BooleanLiteral';
  for (const files of [
    { [file]: position }, { [file]: changed }, { [file]: guard(admission + '\n' + admission, '!register') }, { [file]: guard(admission + ' // changed', '!register') },
    { [root + 'other.ts']: guard(admission, '!register') },
  ]) assert.equal(review(files).pending.length, 2);
  const detected = guard(admission, '!register');
  detected.mutants[1]!.status = 'Killed';
  assert.equal(review({ [file]: detected }).equivalent.length, 0);
});

test('weekly and monthly jobs publish a separate review alongside raw Stryker output', () => {
  const workflow = readFileSync('.github/workflows/maintenance.yml', 'utf8');
  for (const job of ['mutation', 'full']) {
    const body = workflow.split('  ' + job + ':\n')[1]!.split(/\n  \w+:/)[0]!;
    assert.match(body, /jq -e --slurpfile rules \.github\/ci\/reviewed-mutants.json -f \.github\/ci\/mutation-review.jq reports\/mutation\/mutation.json > reports\/mutation\/review.json/);
  }
});

test('reviewing a source guard never exempts the opposite decision or a changed context', () => {
  const file = 'src/application/use_cases/ratings/prefetch_window.ts';
  const line = '          if (productive && workers < width && active()) {';
  const subject = guard(line, 'workers < width');
  const classified = review({ [file]: subject });
  assert.deepEqual(classified.equivalent.map(item => item.replacement), ['true']);
  assert.equal(classified.pending.length, 1);
  assert.equal(review({ [file]: { ...subject, source: line + ' // changed' } }).pending.length, 2);
});

test('both schedules review every shard and the monthly matrix partitions all runtime files once', () => {
  const workflow = readFileSync('.github/workflows/maintenance.yml', 'utf8');
  assert.doesNotMatch(workflow, /if: matrix\.(?:shard|layer) == '(?:cub|infrastructure)'/);
  const yaml = (globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML;
  type Part = { layer: string; sources: string };
  const config = yaml.parse(workflow) as { jobs: { full: { strategy: { matrix: { include: Part[] } } } } };
  const parts = config.jobs.full.strategy.matrix.include;
  assert.equal(new Set(parts.map(part => part.layer)).size, parts.length);
  const expected = globSync('src/**/*.ts');
  const files = parts.flatMap(part => part.sources.split(',').flatMap(pattern => globSync(pattern)));
  assert.deepEqual(files.sort(), expected.sort());
  for (const layer of ['application', 'presentation', 'infrastructure']) {
    assert.ok(parts.filter(part => part.sources.startsWith('src/' + layer + '/')).length > 1, layer);
  }
});

test('the revised-card equivalence applies only to the guarded live transition', () => {
  const name = 'src/domain/value_objects/rating_changes.ts';
  const line = '    return (live[source]?.revised ? card?.[source] : null) ?? merged[source];';
  const sample = guard(line, 'card?.[source]');
  sample.mutants[0]!.mutatorName = 'OptionalChaining';
  sample.mutants[0]!.replacement = 'card[source]';
  assert.equal(review({ [name]: sample }).equivalent.length, 1);
  assert.equal(review({ [name]: { ...sample, source: line.replace('revised', 'unknown') } }).equivalent.length, 0);
});

test('the v1 upgrade shortcut is reviewed only for a single-step schema', () => {
  const file = 'src/infrastructure/repositories/indexeddb/indexeddb_connection.ts';
  const source = '        for (const step of upgrades.slice(event.oldVersion)) step(request.result);';
  const sample = guard(source, 'upgrades.slice(event.oldVersion)');
  const change = sample.mutants[0]!;
  change.mutatorName = 'MethodExpression';
  change.replacement = 'upgrades';
  assert.equal(review({ [file]: sample }).equivalent.length, 1);
  assert.equal(databaseVersionAfterUpgrades, 1, 'revisit the oldVersion slice equivalence before upgrading');
});

test('query cache equivalences require review on an engine upgrade', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
  const reviewed = JSON.parse(readFileSync('.github/ci/reviewed-mutants.json', 'utf8')) as { file: string; reason: string }[];
  const queries = reviewed.filter(rule => rule.file === 'src/infrastructure/system/query_engine.ts');
  assert.ok(queries.length);
  for (const rule of queries) assert.ok(rule.reason.includes('Query Core ' + manifest.dependencies['@tanstack/query-core']));
});

test('the optional activity lookup equivalence only applies while the safe fallback is intact', () => {
  const file = 'src/presentation/lampa/host/active_title.ts';
  const line = '    const current = host.Activity?.active();';
  const sample = guard(line, 'host.Activity?.active');
  sample.mutants[0]!.mutatorName = 'OptionalChaining';
  sample.mutants[0]!.replacement = 'host.Activity.active';
  const wrapped = '  try {\n' + line;
  for (const mutant of sample.mutants) {
    mutant.location.start.line = 2;
    mutant.location.end.line = 2;
  }
  assert.equal(review({ [file]: { ...sample, source: wrapped } }).equivalent.length, 1);
  assert.equal(review({ [file]: { ...sample, source: wrapped.replace('try {', 'if (host) {') } }).equivalent.length, 0);
});
