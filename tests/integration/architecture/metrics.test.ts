import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { maxComplexity, maxFanOut, maxPortMembers, maxProductionLines } from './thresholds';
import { descendants, plantedSources, productionSources, testSources, type SourceFile } from './source_files';

// Each rule is a function of the sources. It runs on the production sources, where it finds nothing,
// and on planted sources, where it must find exactly the violations they plant.

const under = (sources: readonly SourceFile[], prefix: string) => sources.filter(source => source.path.startsWith(prefix));
const repeat = (count: number, line: (index: number) => string) => Array.from({ length: count }, (_, index) => line(index)).join('\n');

function widePorts(sources: readonly SourceFile[]): string[] {
  return under(sources, 'src/application/ports/').flatMap(source => descendants(source.syntax).flatMap(node => {
    if (ts.isInterfaceDeclaration(node) && node.members.length > maxPortMembers) return [node.name.text];
    if (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type) && node.type.members.length > maxPortMembers) return [node.name.text];
    return [];
  }));
}

test('every port interface stays small enough for its consumers', () => {
  assert.deepEqual(widePorts(productionSources), []);
  const members = repeat(maxPortMembers + 1, index => 'm' + index + '(): void;');
  const planted = plantedSources({
    'src/application/ports/system/wide.ts': 'export interface Wide { ' + members + ' }\nexport type Alias = { ' + members + ' };',
  });
  assert.deepEqual(widePorts(planted), ['Wide', 'Alias']);
});

const lineCount = (source: SourceFile) => source.text.replace(/\n$/, '').split('\n').length;

function longModules(sources: readonly SourceFile[]): string[] {
  return sources.filter(source => lineCount(source) > maxProductionLines).map(source => source.path);
}

test('production modules stay short enough to have one responsibility', () => {
  assert.deepEqual(longModules(productionSources), []);
  const planted = plantedSources({
    'src/domain/value_objects/long.ts': repeat(maxProductionLines + 1, index => 'export const v' + index + ' = ' + index + ';') + '\n',
    'src/domain/value_objects/short.ts': repeat(maxProductionLines, index => 'export const v' + index + ' = ' + index + ';') + '\n',
  });
  assert.deepEqual(longModules(planted), ['src/domain/value_objects/long.ts']);
});

// Composition roots wire every collaborator, so their fan-out measures the graph, not a responsibility.
const wiringModules = ['src/bootstrap.ts', 'src/application/composition/compose_poster_ratings.ts'];

// The modules a module names in an import or a re-export.
function dependencies(source: SourceFile): Set<string> {
  return new Set(source.syntax.statements.flatMap(statement =>
    (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text] : []));
}

function wideModules(sources: readonly SourceFile[]): string[] {
  return sources.filter(source => !wiringModules.includes(source.path))
    .filter(source => dependencies(source).size > maxFanOut).map(source => source.path);
}

test('a module depends on few other modules', () => {
  assert.deepEqual(wideModules(productionSources), []);
  const planted = plantedSources({
    'src/application/use_cases/reexports.ts': repeat(maxFanOut + 1, index => "export * from './m" + index + "';"),
    'src/application/use_cases/mixed.ts': repeat(maxFanOut, index => "import { a" + index + " } from './m" + index + "';") + "\nexport { b } from './extra';",
    'src/application/use_cases/repeated.ts': repeat(maxFanOut + 1, index => "import { a" + index + " } from './same';"),
    'src/bootstrap.ts': repeat(maxFanOut + 1, index => "import './m" + index + "';"),
  });
  assert.deepEqual(wideModules(planted), ['src/application/use_cases/reexports.ts', 'src/application/use_cases/mixed.ts']);
});

const isFunction = (node: ts.Node) => ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isArrowFunction(node) ||
  ts.isFunctionExpression(node) || ts.isGetAccessor(node) || ts.isConstructorDeclaration(node);
// Short-circuit operators, including their assignment forms, each add a path.
const branchOperators: readonly ts.SyntaxKind[] = [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken];

// Cyclomatic complexity of one function, not counting the functions nested in it.
function complexity(fn: ts.Node): number {
  let paths = 1;
  const visit = (node: ts.Node): void => {
    if (isFunction(node)) return;
    if (ts.isIfStatement(node) || ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) ||
        ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isCaseClause(node) || ts.isCatchClause(node) ||
        ts.isConditionalExpression(node)) paths++;
    if (ts.isBinaryExpression(node) && branchOperators.includes(node.operatorToken.kind)) paths++;
    node.forEachChild(visit);
  };
  fn.forEachChild(visit);
  return paths;
}

function complexFunctions(sources: readonly SourceFile[]): string[] {
  return sources.flatMap(source => descendants(source.syntax).filter(isFunction)
    .filter(fn => complexity(fn) > maxComplexity)
    .map(fn => source.path + ':' + (source.syntax.getLineAndCharacterOfPosition(fn.getStart()).line + 1)));
}

test('a function has few paths through it', () => {
  assert.deepEqual(complexFunctions(productionSources), []);
  const operators = ['&&', '||', '??', '&&=', '||=', '??='];
  const planted = plantedSources(Object.fromEntries(operators.map((operator, index) => ['src/domain/value_objects/paths' + index + '.ts',
    'export function paths(v: { a?: number }) {\n' + repeat(maxComplexity, () => '  v.a ' + operator + ' 1;') + '\n  return () => v.a;\n}\n'])));
  assert.deepEqual(complexFunctions(planted), operators.map((_, index) => 'src/domain/value_objects/paths' + index + '.ts:1'));
});

function entityCopies(sources: readonly SourceFile[]): string[] {
  return under(sources, 'src/domain/entities/').flatMap(source => source.syntax.statements.flatMap(node => {
    if (!ts.isClassDeclaration(node) || !node.name) return [];
    const entity = node.name.text;
    return node.members.flatMap(member => {
      if (!ts.isMethodDeclaration(member) || member.modifiers?.some(m => m.kind === ts.SyntaxKind.StaticKeyword)) return [];
      const name = member.name.getText(source.syntax);
      const returns = member.type?.getText(source.syntax) === entity ? [entity + '.' + name + ' returns ' + entity] : [];
      const creates = member.body ? descendants(member.body)
        .filter(child => ts.isNewExpression(child) && child.expression.getText(source.syntax) === entity)
        .map(() => entity + '.' + name + ' creates ' + entity) : [];
      return [...returns, ...creates];
    });
  }));
}

test('entity methods change their own instance instead of returning a new one', () => {
  assert.deepEqual(entityCopies(productionSources), []);
  const planted = plantedSources({
    'src/domain/entities/title.ts': 'export class Title {\n  static unseen(): Title { return new Title(); }\n  copy(): Title { return new Title(); }\n  fail(): void {}\n}\n',
  });
  assert.deepEqual(entityCopies(planted), ['Title.copy returns Title', 'Title.copy creates Title']);
});

// Time, timers, randomness, logging, the runtime and browser globals reach the core only through ports.
const forbiddenInCore = ['Date', 'setTimeout', 'setInterval', 'clearTimeout', 'queueMicrotask', 'requestAnimationFrame',
  'Math.random', 'console', 'window', 'document', 'globalThis', 'self', 'indexedDB', 'fetch', 'XMLHttpRequest', 'localStorage',
  'navigator', 'performance', 'process', 'Bun'];

function coreGlobals(sources: readonly SourceFile[]): string[] {
  return sources.filter(source => /^src\/(?:domain|application)\//.test(source.path)).flatMap(source => descendants(source.syntax).flatMap(node => {
    const declares = 'name' in node.parent && (node.parent as { name?: ts.Node }).name === node;
    const text = ts.isIdentifier(node) && !declares && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ? node.text
      : ts.isPropertyAccessExpression(node) ? node.getText(source.syntax) : null;
    return text && forbiddenInCore.includes(text) ? [source.path + ': ' + text] : [];
  }));
}

test('domain and application code reach time, logging and the browser only through ports', () => {
  assert.deepEqual(coreGlobals(productionSources), []);
  const planted = plantedSources({
    'src/application/use_cases/leaky.ts': [
      'export const now = () => Date.now() + Math.random() + performance.now();',
      'export const log = (m: string) => globalThis.console.log(m);',
      'export const env = () => process.env.X ?? Bun.version;',
      'export const local = (v: { console: number }) => v.console;',
    ].join('\n'),
    'src/infrastructure/system/clock.ts': 'export const now = () => Date.now();',
  });
  assert.deepEqual(coreGlobals(planted).map(found => found.split(': ')[1]),
    ['Date', 'Math.random', 'performance', 'globalThis', 'process', 'Bun']);
});

// A port has behaviour: an interface with a method. Data interfaces such as events are payloads.
function portNames(sources: readonly SourceFile[]): Set<string> {
  const behaves = (member: ts.TypeElement) => ts.isMethodSignature(member) || ts.isCallSignatureDeclaration(member) ||
    (ts.isPropertySignature(member) && member.type !== undefined && ts.isFunctionTypeNode(member.type));
  return new Set(under(sources, 'src/application/ports/').flatMap(source => source.syntax.statements
    .filter(ts.isInterfaceDeclaration).filter(node => node.members.some(behaves)).map(node => node.name.text)));
}

// Ports are implemented by adapters, ports, the composition, bootstrap and tests.
const portImplementationPlaces = /^src\/(?:infrastructure\/|application\/ports\/|application\/composition\/|bootstrap\.ts$)/;

function portImplementations(sources: readonly SourceFile[]): string[] {
  const ports = portNames(sources);
  return sources.filter(source => source.path.startsWith('src/') && !portImplementationPlaces.test(source.path)).flatMap(source =>
    descendants(source.syntax).flatMap(node => {
      // A value typed as a port: an annotated variable or property, a satisfies or as expression,
      // a function that returns one, or a class that implements one.
      const annotated = (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) && node.type && node.initializer;
      const returns = (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node)) && node.type && node.body;
      const typed = annotated || returns ? node.type?.getText(source.syntax)
        : ts.isSatisfiesExpression(node) || ts.isAsExpression(node) ? node.type.getText(source.syntax)
        : ts.isClassDeclaration(node) ? node.heritageClauses?.flatMap(clause => clause.types.map(type => type.getText(source.syntax))).join(',') : undefined;
      return (typed?.split(/[^A-Za-z]+/) ?? []).filter(name => ports.has(name)).map(name => source.path + ': ' + name);
    }));
}

test('ports are implemented only by adapters, ports, the composition, bootstrap and tests', () => {
  assert.ok(portNames(productionSources).has('RatingsSource') && portNames(productionSources).has('Scheduler'));
  assert.deepEqual(portImplementations(productionSources), []);
  const planted = plantedSources({
    'src/application/ports/system/clock.ts': 'export interface Clock { now(): number }\nexport interface Tick { readonly at: number }',
    'src/application/use_cases/fake.ts': [
      'export const annotated: Clock = { now: () => 0 };',
      'export const asserted = { now: () => 0 } satisfies Clock;',
      'export function returned(): Clock { return { now: () => 0 }; }',
      'export class Implemented implements Clock { now() { return 0; } }',
      'export const data: Tick = { at: 0 };',
    ].join('\n'),
    'src/infrastructure/system/clock.ts': 'export const systemClock: Clock = { now: () => 0 };',
  });
  assert.deepEqual(portImplementations(planted), Array(4).fill('src/application/use_cases/fake.ts: Clock'));
});

const thresholdsModule = /(?:^|\/)thresholds['"]?$/;

// A threshold is compared as it is: a test may use it only as the right side of `>`, or as the
// length of a planted fixture, `repeat(threshold, ...)` or `repeat(threshold + 1, ...)`. Arithmetic
// or a copy elsewhere would loosen the ceiling without touching the file the hook guards.
function loosenedThresholds(sources: readonly SourceFile[]): string[] {
  return sources.flatMap(source => {
    const names = new Set(source.syntax.statements.filter(ts.isImportDeclaration)
      .filter(declaration => ts.isStringLiteral(declaration.moduleSpecifier) && thresholdsModule.test(declaration.moduleSpecifier.text))
      .flatMap(declaration => {
        const bindings = declaration.importClause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) return [bindings.name.text];
        return bindings && ts.isNamedImports(bindings) ? bindings.elements.map(element => element.name.text) : [];
      }));
    return descendants(source.syntax).flatMap(identifier => {
      if (!ts.isIdentifier(identifier) || !names.has(identifier.text) || ts.isImportSpecifier(identifier.parent) || ts.isNamespaceImport(identifier.parent)
        || (ts.isPropertyAccessExpression(identifier.parent) && identifier.parent.name === identifier)) return [];
      // A namespace import is read as a threshold through its property: limits.maxFanOut.
      const node: ts.Expression = ts.isPropertyAccessExpression(identifier.parent) && identifier.parent.expression === identifier ? identifier.parent : identifier;
      const parent = node.parent;
      const compared = ts.isBinaryExpression(parent) && parent.right === node && parent.operatorToken.kind === ts.SyntaxKind.GreaterThanToken;
      const plusOne = ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.PlusToken
        && ts.isNumericLiteral(parent.right) && parent.right.text === '1';
      const length = plusOne ? parent : node;
      const repeated = ts.isCallExpression(length.parent) && length.parent.arguments[0] === length
        && ts.isIdentifier(length.parent.expression) && length.parent.expression.text === 'repeat';
      return compared || repeated ? [] : [source.path + ':' + (source.syntax.getLineAndCharacterOfPosition(node.getStart()).line + 1)];
    });
  });
}

test('a test compares each architecture threshold as it is', () => {
  assert.deepEqual(loosenedThresholds(testSources()), []);
  const planted = plantedSources({
    'tests/integration/loose.test.ts': [
      "import { maxFanOut, maxComplexity as limit } from './thresholds';",
      'const fine = (n: number) => n > maxFanOut || repeat(maxFanOut + 1, String) || repeat(limit, String);',
      'const wider = (n: number) => n > maxFanOut + 5;',
      'const copy = limit * 2;',
      'const flipped = (n: number) => maxFanOut < n;',
      'const plusTwo = repeat(maxFanOut + 2, String);',
    ].join('\n'),
    'tests/integration/namespace.test.ts': [
      "import * as limits from './thresholds';",
      'const viaNamespace = (n: number) => n > limits.maxFanOut || n > limits.maxFanOut + 5;',
    ].join('\n'),
  });
  assert.deepEqual(loosenedThresholds(planted), [
    'tests/integration/loose.test.ts:3', 'tests/integration/loose.test.ts:4',
    'tests/integration/loose.test.ts:5', 'tests/integration/loose.test.ts:6',
    'tests/integration/namespace.test.ts:2',
  ]);
});
