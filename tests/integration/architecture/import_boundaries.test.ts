import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cruise, type IConfiguration } from 'dependency-cruiser';

const root = fileURLToPath(new URL('../../../', import.meta.url));

// Runs the rules of this repository in process, as `depcruise --config` would from the fixture:
// rule paths are relative to the working directory, and the configuration reads it when loaded,
// so each fixture gets its own copy, and the installed packages. The working directory is process-wide, so runs take turns.
let previousRun: Promise<unknown> = Promise.resolve();

function checkImports(modules: Record<string, string>) {
  const run = previousRun.then(() => cruiseFixture(modules));
  previousRun = run.catch(() => undefined);
  return run;
}

async function cruiseFixture(modules: Record<string, string>) {
  const cwd = mkdtempSync(join(tmpdir(), 'ratings-imports-'));
  const previous = process.cwd();
  try {
    for (const [name, source] of Object.entries(modules)) {
      // Tests can plant real assets and repository checks outside src/.
      const asset = name.startsWith('assets/');
      const file = join(cwd, asset || name.startsWith('scripts/') || name.startsWith('tests/') ? '' : 'src', asset ? name : name + '.ts');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    copyFileSync(join(root, '.dependency-cruiser.cjs'), join(cwd, '.dependency-cruiser.cjs'));
    symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'));
    process.chdir(cwd);
    const config = createRequire(import.meta.url)(join(cwd, '.dependency-cruiser.cjs')) as IConfiguration;
    const result = await cruise(['src', 'scripts', 'tests'].filter(directory => existsSync(directory)),
      { ...config.options, ruleSet: config, validate: true, outputType: 'err' });
    const output = typeof result.output === 'string' ? result.output : JSON.stringify(result.output);
    return { status: result.exitCode, output: stripVTControlCharacters(output) };
  } finally {
    process.chdir(previous);
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('two use cases can import a shared application DTO', async () => {
  const result = await checkImports({
    'application/dto/result': 'export interface Result { count: number }',
    'application/use_cases/find': "export type { Result } from '../dto/result';",
    'application/use_cases/refresh': "export type { Result } from '../dto/result';",
  });
  assert.equal(result.status, 0, result.output);
});

test('technology adapters cannot import each other in either direction', async () => {
  const result = await checkImports({
    'infrastructure/external/cub/response': 'export interface Response { id: number }',
    'infrastructure/repositories/indexeddb/schema/v1': 'export interface Stored { id: string }',
    'infrastructure/external/cub/probe': "export type { Stored } from '../../repositories/indexeddb/schema/v1';",
    'infrastructure/repositories/indexeddb/probe': "export type { Response } from '../../external/cub/response';",
  });
  assert.ok(result.status !== null && result.status > 0, result.output);
  assert.match(result.output, /boundary-infrastructure-external-cub/);
  assert.match(result.output, /boundary-infrastructure-repositories/);
});

test('another storage adapter cannot import the IndexedDB storage schema', async () => {
  const result = await checkImports({
    'infrastructure/repositories/indexeddb/schema/v1': 'export interface Stored { expires: number }',
    'infrastructure/repositories/remote/probe': "export type { Stored } from '../indexeddb/schema/v1';",
  });
  assert.match(result.output, /unknown-importer/);
});

test('an unregistered adapter cannot depend on a registered adapter', async () => {
  const result = await checkImports({
    'infrastructure/external/cub/response': 'export interface Response { id: number }',
    'infrastructure/new_adapter/glue': "export type { Response } from '../external/cub/response';",
  });
  assert.ok(result.status !== null && result.status > 0, result.output);
  assert.match(result.output, /unknown-importer: src\/infrastructure\/new_adapter\/glue.ts → src\/infrastructure\/external\/cub\/response.ts/);
  assert.doesNotMatch(result.output, /resolve-imports/);
});

test('project directories containing node_modules in their names are still checked', async () => {
  const result = await checkImports({
    'infrastructure/external/cub/source': "export * from './my_node_modules/probe';",
    'infrastructure/external/cub/my_node_modules/probe': "export * from '../../../repositories/indexeddb/schema/v1';",
    'infrastructure/repositories/indexeddb/schema/v1': 'export const version = 1;',
  });
  assert.ok(result.status !== null && result.status > 0, result.output);
  assert.match(result.output, /boundary-infrastructure-external-cub/);
});

test('presentation cannot directly import a shared application DTO', async () => {
  const result = await checkImports({
    'application/dto/result': 'export interface Result { count: number }',
    'presentation/lampa/controllers/probe': "export type { Result } from '../../../application/dto/result';",
  });
  assert.match(result.output, /boundary-presentation-lampa-controllers/);
});

test('presentation cannot depend on domain functions or domain types', async () => {
  const result = await checkImports({
    'domain/value_objects/score': 'export type Score = string; export const score = () => "8.0";',
    'presentation/lampa/presenters/value': "export { score } from '../../../domain/value_objects/score';",
    'presentation/lampa/host/type': "export type { Score } from '../../../domain/value_objects/score';",
  });
  assert.match(result.output, /boundary-presentation-lampa-presenters: src\/presentation\/lampa\/presenters\/value.ts/);
  assert.match(result.output, /boundary-presentation-lampa-host: src\/presentation\/lampa\/host\/type.ts/);
});

test('presentation consumes the public contract and cannot reach the facade or use cases', async () => {
  const modules = {
    'application/contracts/poster_ratings': 'export interface PosterRatingsService { clear(): Promise<void> }',
    'application/facade/poster_ratings_service': 'export const createPosterRatingsService = () => ({});',
    'presentation/lampa/controllers/result': "export type { PosterRatingsService } from '../../../application/contracts/poster_ratings';",
  };
  const allowed = await checkImports(modules);
  assert.equal(allowed.status, 0, allowed.output);
  const forbidden = await checkImports({
    ...modules,
    'presentation/lampa/controllers/factory': "export * from '../../../application/facade/poster_ratings_service';",
  });
  assert.match(forbidden.output, /boundary-presentation-lampa-controllers: src\/presentation\/lampa\/controllers\/factory.ts/);
});

test('the public contract cannot expose a domain type through a re-export', async () => {
  const result = await checkImports({
    'domain/value_objects/score': 'export type Score = string;',
    'application/contracts/poster_ratings': "export type { Score } from '../../domain/value_objects/score';",
    'presentation/lampa/controllers/probe': "export type { Score } from '../../../application/contracts/poster_ratings';",
  });
  assert.match(result.output, /boundary-application-contracts/);
});

test('views draw view models and cannot read the contract, and the host cannot reach views', async () => {
  const result = await checkImports({
    'application/contracts/poster_ratings': 'export interface DisplayedRatings { imdb: string | null }',
    'presentation/lampa/presenters/badge': 'export interface BadgeViewModel { label: string | null }',
    'presentation/lampa/views/badge': "export type { BadgeViewModel } from '../presenters/badge';",
    'presentation/lampa/views/probe': "export type { DisplayedRatings } from '../../../application/contracts/poster_ratings';",
    'presentation/lampa/host/probe': "export * from '../views/badge';",
  });
  assert.match(result.output, /boundary-presentation-lampa-views: src\/presentation\/lampa\/views\/probe.ts/);
  assert.match(result.output, /boundary-presentation-lampa-host: src\/presentation\/lampa\/host\/probe.ts/);
  assert.doesNotMatch(result.output, /views\/badge.ts →/);
});

test('session state cannot depend on use cases, and ports cannot depend on sessions', async () => {
  const result = await checkImports({
    'application/use_cases/ratings/show': 'export const show = 1;',
    'application/session/store': "export { show } from '../use_cases/ratings/show';",
    'application/ports/system/clock': "export * from '../../session/store';",
  });
  assert.match(result.output, /boundary-application-session/);
  assert.match(result.output, /boundary-application-ports/);
});

test('placement rules include isolated modules without imports or importers', async () => {
  const valid = { 'domain/value_objects/example': 'export type Example = string;' };
  assert.equal((await checkImports(valid)).status, 0);
  const result = await checkImports({ ...valid, 'misc/orphan': 'export const orphan = true;' });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /src\/misc\/orphan\.ts/);
  assert.doesNotMatch(result.output, /src\/domain\/value_objects\/example\.ts/);
});

test('bootstrap wires registered production modules and rejects unregistered local helpers', async () => {
  const modules = {
    'infrastructure/external/cub/source': 'export const source = 1;',
    bootstrap: "export { source } from './infrastructure/external/cub/source';",
  };
  assert.equal((await checkImports(modules)).status, 0);
  const result = await checkImports({
    ...modules, '../outside': 'export const value = 1;',
    bootstrap: "export { value } from '../outside';",
  });
  assert.match(result.output, /boundary-bootstrap/);
});

test('domain values cannot depend on services or entities, and entities cannot depend on services', async () => {
  const result = await checkImports({
    'domain/services/policy': 'export const policy = 1;',
    'domain/entities/title': "export { policy } from '../services/policy';",
    'domain/value_objects/value': "export type { Title } from '../entities/other';",
    'domain/entities/other': 'export class Title {}',
    'domain/value_objects/next': "export * from '../services/policy';",
  });
  assert.match(result.output, /boundary-domain-entities: src\/domain\/entities\/title.ts/);
  assert.match(result.output, /boundary-domain-value_objects: src\/domain\/value_objects\/value.ts/);
  assert.match(result.output, /boundary-domain-value_objects: src\/domain\/value_objects\/next.ts/);
});

test('a domain service may use entities and values', async () => {
  const result = await checkImports({
    'domain/value_objects/score': 'export type Score = string;',
    'domain/entities/title': "import type { Score } from '../value_objects/score'; export class Title { score: Score = ''; }",
    'domain/services/merge': "import type { Title } from '../entities/title'; export const pick = (a: Title, b: Title) => a.score || b.score;",
  });
  assert.equal(result.status, 0, result.output);
});

test('production modules cannot be named common, helpers or utils', async () => {
  const result = await checkImports({
    'domain/value_objects/utils': 'export const id = 1;',
    'domain/value_objects/score': "export { id } from './utils';",
  });
  assert.match(result.output, /no-generic-module-names/);
});

test('every generic module name and a generic folder are rejected', async () => {
  const names = ['common', 'helpers', 'helper', 'utils', 'util', 'common/index'];
  const result = await checkImports(Object.fromEntries([
    ...names.map((name): [string, string] => ['domain/value_objects/' + name, 'export const id = 1;']),
    ...names.map((name, index): [string, string] => ['domain/value_objects/probe' + index, "export { id } from './" + name + "';"]),
  ]));
  for (const index of names.keys()) assert.match(result.output, new RegExp('no-generic-module-names: src/domain/value_objects/probe' + index + '[.]ts'), names[index]);
});

test('use cases cannot write rated titles past the title store', async () => {
  const result = await checkImports({
    'application/ports/repositories/title_repository': 'export interface RatedTitleRepository { clear(): Promise<void> }',
    'application/session/title_store': "export type { RatedTitleRepository } from '../ports/repositories/title_repository';",
    'application/use_cases/ratings/bypass': "export type { RatedTitleRepository } from '../../ports/repositories/title_repository';",
  });
  assert.match(result.output, /repository-only-through-title-store: src\/application\/use_cases\/ratings\/bypass.ts/);
  assert.doesNotMatch(result.output, /title_store.ts →/);
});

test('the plugin and the repository checks cannot import each other', async () => {
  const result = await checkImports({
    'domain/value_objects/score': 'export const score = 1;',
    'scripts/checks/probe': "export { score } from '../../src/domain/value_objects/score';",
    'domain/value_objects/probe': "export * from '../../../scripts/checks/probe';",
  });
  assert.match(result.output, /scripts-must-not-import-plugin: scripts\/checks\/probe.ts/);
  assert.match(result.output, /plugin-must-not-import-scripts: src\/domain\/value_objects\/probe.ts/);
});

test('repository checks cannot use generic module names either', async () => {
  const result = await checkImports({
    'scripts/checks/helpers': 'export const x = 1;',
    'scripts/checks/probe': "export { x } from './helpers';",
  });
  assert.match(result.output, /no-generic-module-names: scripts\/checks\/probe.ts/);
});

test('unit tests stay isolated from adapters, the composed graph and integration support', async () => {
  const result = await checkImports({
    'infrastructure/system/system_clock': 'export const systemClock = 1;',
    'application/composition/compose': 'export const compose = 1;',
    'tests/integration/application/core': 'export const createCore = 1;',
    'tests/fixtures/builders/media': 'export const key = 1;',
    'tests/unit/adapter.test': "export * from '../../src/infrastructure/system/system_clock';",
    'tests/unit/graph.test': "export * from '../../src/application/composition/compose';",
    'tests/unit/core.test': "export * from '../integration/application/core';",
    'tests/unit/builders.test': "export * from '../fixtures/builders/media';",
  });
  for (const probe of ['adapter', 'graph', 'core']) assert.match(result.output, new RegExp('unit-tests-stay-isolated: tests/unit/' + probe));
  assert.doesNotMatch(result.output, /builders\.test/);
});

test('unit tests cannot import bootstrap, an integration test or the browser support either', async () => {
  const result = await checkImports({
    'bootstrap': 'export const start = 1;',
    'tests/integration/flow.test': 'export const flow = 1;',
    'tests/fixtures/browser/browser': 'export const page = 1;',
    'tests/unit/bootstrap.test': "export * from '../../src/bootstrap';",
    'tests/unit/flow.test': "export * from '../integration/flow.test';",
    'tests/unit/browser.test': "export * from '../fixtures/browser/browser';",
  });
  for (const probe of ['bootstrap', 'flow', 'browser']) assert.match(result.output, new RegExp('unit-tests-stay-isolated: tests/unit/' + probe));
});

test('views use only the types of presenters, not their functions', async () => {
  const result = await checkImports({
    'presentation/lampa/presenters/badge': 'export interface Badge { text: string }\nexport const present = (): Badge => ({ text: "" });',
    'presentation/lampa/views/typed': "import type { Badge } from '../presenters/badge';\nexport const draw = (badge: Badge) => badge.text;",
    'presentation/lampa/views/calling': "import { present } from '../presenters/badge';\nexport const draw = () => present();",
  });
  assert.match(result.output, /views-draw-view-models-only/);
  assert.doesNotMatch(result.output, /views\/typed/);
});

test('only the title store module itself may import the repository port', async () => {
  const result = await checkImports({
    'application/ports/repositories/title_repository': 'export interface Repository { find(): void }',
    'application/session/title_store_extra': "export type { Repository } from '../ports/repositories/title_repository';",
  });
  assert.match(result.output, /repository-only-through-title-store/);
});

test('repository check rules leave files, processes and git to their commands', async () => {
  const result = await checkImports({
    'scripts/checks/links/rule': "import { readFileSync } from 'node:fs';\nexport const read = () => readFileSync('x');",
    'scripts/checks/links/check_links': "import { readFileSync } from 'node:fs';\nimport { read } from './rule';\nreadFileSync('x'); read();",
    'scripts/checks/repository_files': "import { spawnSync } from 'node:child_process';\nexport const git = () => spawnSync('git');",
  });
  assert.match(result.output, /repository-check-rules-are-pure/);
  assert.match(result.output, /links\/rule/);
  assert.doesNotMatch(result.output, /check_links|repository_files/);
});

test('repository check rules reach no file system, process, git or host module under any name', async () => {
  const modules = ['child_process', 'fs', 'fs/promises', 'os', 'process', 'http', 'module', 'readline', 'worker_threads']
    .flatMap(name => [name, 'node:' + name]).concat(['happy-dom']);
  const result = await checkImports(Object.fromEntries(modules.map((name, index) =>
    ['scripts/checks/probe/rule' + index, "import * as probe from '" + name + "';\nexport const used = probe;"])));
  for (const index of modules.keys()) assert.match(result.output, new RegExp('repository-check-rules-are-pure: scripts/checks/probe/rule' + index + '[.]ts'), modules[index]);
});

test('repository check rules may use path, url and the TypeScript parser', async () => {
  const modules = ['path', 'node:path', 'url', 'node:url', 'typescript'];
  const result = await checkImports(Object.fromEntries(modules.map((name, index) =>
    ['scripts/checks/probe/rule' + index, "import * as probe from '" + name + "';\nexport const used = probe;"])));
  assert.equal(result.status, 0, result.output);
});

test('only the settings icon adapter can load the shared monogram, never other assets', async () => {
  const mark = "import svg from '../../../../assets/brand/mark.svg' with { type: 'text' }; export default svg;";
  const files = { 'assets/brand/mark.svg': '<svg/>', 'presentation/lampa/settings/extension_icon': mark };
  const allowed = await checkImports(files);
  assert.equal(allowed.status, 0, allowed.output);
  const denied = await checkImports({
    ...files,
    'presentation/lampa/settings/other': mark,
    'presentation/lampa/views/icon': mark,
    'assets/brand/other.svg': '<svg/>',
    'presentation/lampa/settings/extension_icon': mark.replace('mark.svg', 'other.svg'),
  });
  assert.match(denied.output, /boundary-presentation-lampa-views/);
  assert.match(denied.output, /settings\/other.ts .*assets\/brand\/mark.svg/);
  assert.match(denied.output, /settings\/extension_icon.ts .*assets\/brand\/other.svg/);
});

test('a unit test cannot reach adapters or e2e through fixtures', async () => {
  const result = await checkImports({
    'infrastructure/system/clock': 'export const now = 1;',
    'tests/e2e/lampa/search.test': 'export const search = 1;',
    'tests/fixtures/fakes/clock': "export * from '../../../src/infrastructure/system/clock';",
    'tests/fixtures/builders/media': "export * from '../../e2e/lampa/search.test';",
    'tests/unit/domain/example.test': "export * from '../../fixtures/fakes/clock'; export * from '../../fixtures/builders/media';",
  });
  assert.match(result.output, /unit-tests-stay-isolated/);
  assert.match(result.output, /infrastructure\/system\/clock/);
  assert.match(result.output, /e2e\/lampa\/search/);
});

test('the plugin and tooling cannot depend on root test fixtures', async () => {
  const result = await checkImports({
    'tests/fixtures/builders/media': 'export const key = 1;',
    'scripts/testing/start': "export * from '../../tests/fixtures/builders/media';",
    'bootstrap': "export * from '../tests/fixtures/builders/media';",
  });
  assert.equal(result.output.match(/production-must-not-import-tests/g)?.length, 2, result.output);
});
