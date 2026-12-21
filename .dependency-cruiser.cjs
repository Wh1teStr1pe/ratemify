const { existsSync } = require('node:fs');

const contracts = 'application/contracts/';
const portError = 'application/ports/errors/';
const host = 'presentation/lampa/host/';
const presenters = 'presentation/lampa/presenters/';
const views = 'presentation/lampa/views/';
const settings = 'presentation/lampa/settings/';
const sources = 'presentation/lampa/sources/';
const markup = 'presentation/lampa/markup/';

// Who may import what. The strings are project-relative paths after module resolution.
// See docs/architecture/guides/layers.md for the responsibility of each location.
const allowed = {
  'domain/value_objects': ['domain/value_objects/'],
  // A domain service holds a rule over several entities, so it reads them; an entity does not
  // depend on the services that coordinate it.
  'domain/services': ['domain/value_objects/', 'domain/entities/', 'domain/services/'],
  'domain/entities': ['domain/value_objects/', 'domain/entities/'],
  'application/ports/external': ['domain/value_objects/', portError, 'application/ports/external/'],
  'application/ports/repositories': ['domain/value_objects/', 'domain/entities/', portError, 'application/ports/repositories/'],
  'application/ports/system': ['application/ports/system/'],
  'application/ports/errors': [],
  'application/dto': ['domain/value_objects/', 'application/dto/'],
  'application/session': ['domain/value_objects/', 'domain/entities/', 'application/ports/', 'application/session/'],
  'application/use_cases': ['domain/', 'application/ports/', 'application/dto/', 'application/session/', 'application/use_cases/'],
  'application/mappers': ['domain/value_objects/', 'domain/services/', contracts, 'application/dto/', 'application/mappers/'],
  'application/facade': [contracts, 'application/mappers/', 'application/dto/', 'application/use_cases/', 'application/facade/'],
  'application/composition': ['domain/value_objects/', contracts, 'application/facade/', 'application/dto/', 'application/ports/', 'application/session/', 'application/use_cases/', 'application/composition/'],
  'application/contracts': [],
  'infrastructure/external/cub': ['domain/value_objects/', 'application/ports/external/', portError, 'infrastructure/external/cub/'],
  'infrastructure/repositories/indexeddb': ['domain/value_objects/', 'domain/entities/', 'application/ports/repositories/', portError, 'infrastructure/repositories/indexeddb/'],
  'infrastructure/system': ['application/ports/system/', 'infrastructure/system/'],
  'presentation/lampa/sources': [contracts, sources],
  'presentation/lampa/markup': [markup],
  'presentation/lampa/host': [contracts, sources, markup, host],
  'presentation/lampa/presenters': [contracts, sources, presenters],
  'presentation/lampa/views': [presenters, sources, markup, views],
  'presentation/lampa/settings': [contracts, sources, host, settings],
  'presentation/lampa/controllers': [contracts, sources, markup, host, presenters, views, settings, 'presentation/lampa/controllers/'],
};

const productionLayers = Object.keys(allowed).map(layer => layer + '/').join('|');
const knownSource = '^src/(?:' + productionLayers + '|bootstrap\\.ts$)';

const forbidden = Object.entries(allowed).map(([layer, targets]) => ({
  name: 'boundary-' + layer.replaceAll('/', '-'),
  severity: 'error',
  from: {
    path: '^src/' + layer + '/',
    ...(layer + '/' === settings ? { pathNot: '^src/' + settings + 'extension_icon[.]ts$' } : {}),
  },
  to: {
    // Check all project-local imports, including files outside src/.
    dependencyTypes: ['local', 'localmodule', 'aliased'],
    ...(targets.length ? { pathNot: '^src/(?:' + targets.join('|') + ')' } : {}),
  },
}));

module.exports = {
  forbidden: [
    ...forbidden,
    {
      name: 'boundary-extension-icon',
      severity: 'error',
      from: { path: '^src/' + settings + 'extension_icon[.]ts$' },
      to: {
        dependencyTypes: ['local', 'localmodule', 'aliased'],
        pathNot: '^assets/brand/mark[.]svg$|^src/' + settings + 'extension_name[.]ts$',
      },
    },
    {
      name: 'boundary-bootstrap',
      severity: 'error',
      from: { path: '^src/bootstrap\\.ts$' },
      to: { dependencyTypes: ['local', 'localmodule', 'aliased'], pathNot: '^src/(?:' + productionLayers + ')' },
    },
    {
      // The title store is the single writer of rated titles.
      name: 'repository-only-through-title-store',
      severity: 'error',
      from: { path: '^src/application/', pathNot: '^src/application/(?:session/title_store[.]ts$|ports/|composition/)' },
      to: { path: '^src/application/ports/repositories/' },
    },
    {
      // A view draws the view model it is given; presenting is the controller's call.
      name: 'views-draw-view-models-only',
      severity: 'error',
      from: { path: '^src/presentation/lampa/views/' },
      to: { path: '^src/presentation/lampa/presenters/', dependencyTypesNot: ['type-only'] },
    },
    {
      // A rule of a repository check is pure; its command reads files and git, and report.ts prints.
      // A rule may use paths, URLs and the TypeScript parser, and no other runtime or package module.
      name: 'repository-check-rules-are-pure',
      severity: 'error',
      from: { path: '^scripts/checks/', pathNot: '(?:^|/)(?:check_[^/]+|repository_files|report)[.]ts$' },
      to: {
        dependencyTypes: ['core', 'npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-bundled', 'npm-no-pkg', 'npm-unknown'],
        pathNot: '^(?:node:)?(?:path|url)$|(?:^|/)node_modules/typescript/',
      },
    },
    {
      // Name a module after its responsibility, not after its kind.
      name: 'no-generic-module-names',
      severity: 'error',
      from: { path: '^(?:src|scripts|tests)/' },
      to: { path: '/(?:common|helpers|helper|utils|util)(?:/|[.]ts$)' },
    },
    {
      // A unit test exercises one rule or use case with fakes (AGENTS.md); collaborating
      // components and real adapters belong to integration tests.
      name: 'unit-tests-stay-isolated',
      severity: 'error',
      from: { path: '^tests/unit/' },
      to: { reachable: true, path: '^(?:src/(?:infrastructure/|application/composition/|bootstrap[.]ts$)|tests/(?:integration|e2e|fixtures/browser)/)' },
    },
    {
      // Repository checks and the plugin are separate programs; only tests may use both.
      name: 'plugin-must-not-import-scripts',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^scripts/' },
    },
    {
      name: 'scripts-must-not-import-plugin',
      severity: 'error',
      from: { path: '^scripts/' },
      to: { path: '^src/' },
    },
    {
      name: 'keep-core-independent',
      severity: 'error',
      from: { path: '^src/(?:domain|application)/' },
      to: { dependencyTypes: ['core', 'npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-bundled', 'npm-no-pkg'] },
    },
    {
      name: 'unknown-isolated-module',
      severity: 'error',
      from: { path: '^src/', pathNot: knownSource, orphan: true },
      to: {},
    },
    {
      name: 'unknown-importer',
      severity: 'error',
      from: { path: '^src/', pathNot: knownSource },
      to: {},
    },
    {
      name: 'import-known-source-location',
      severity: 'error',
      from: {},
      to: {
        path: '^src/',
        pathNot: knownSource,
      },
    },
    {
      name: 'production-must-not-import-tests',
      severity: 'error',
      from: { pathNot: '^tests/' },
      to: { path: '^tests/' },
    },
    {
      name: 'resolve-imports',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-import-cycles',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'browser', 'default'] },
    doNotFollow: { path: '(^|/)node_modules(/|$)' },
    tsPreCompilationDeps: true,
    ...(existsSync('tsconfig.json') && { tsConfig: { fileName: 'tsconfig.json' } }),
  },
};
