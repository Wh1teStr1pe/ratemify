import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { descendants, plantedSources, productionSources, root, type SourceFile } from './source_files';

const at = (source: SourceFile, node: ts.Node) =>
  source.path + ':' + (source.syntax.getLineAndCharacterOfPosition(node.getStart(source.syntax)).line + 1);
const exported = (node: ts.Node) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some(m => m.kind === ts.SyntaxKind.ExportKeyword);

// The text a caller of the declaration sees: a function's parameters and result, not its body.
function signature(source: SourceFile, node: ts.Statement): string {
  if (ts.isFunctionDeclaration(node)) return [...node.parameters, ...(node.type ? [node.type] : [])].map(part => part.getText(source.syntax)).join(',');
  return node.getText(source.syntax);
}

// Each rule is a function of the sources. It runs on the production sources, where it finds nothing,
// and on planted sources, where it must find exactly the violations they plant.
const under = (sources: readonly SourceFile[], prefix: string) => sources.filter(source => source.path.startsWith(prefix));

const entityTypes = /\bRatedTitle(?:State|View)?\b/;

function useCaseLeaks(sources: readonly SourceFile[]): string[] {
  return under(sources, 'src/application/use_cases/').flatMap(source => source.syntax.statements
    .filter(node => exported(node) && entityTypes.test(signature(source, node)))
    .map(node => at(source, node)));
}

test('use cases hand out DTOs, never the entity or its state', () => {
  assert.deepEqual(useCaseLeaks(productionSources), []);
  const planted = plantedSources({
    'src/application/use_cases/leak.ts': [
      'export function find(): RatedTitle { return load(); }',
      'export function state(title: RatedTitleState) { return title.id; }',
      'export const view: RatedTitleView | null = null;',
      'export function count(): number { const title: RatedTitle = load(); return 1; }',
    ].join('\n'),
  });
  assert.deepEqual(useCaseLeaks(planted), ['src/application/use_cases/leak.ts:1', 'src/application/use_cases/leak.ts:2', 'src/application/use_cases/leak.ts:3']);
});

const isReadonly = (node: ts.Node) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some(m => m.kind === ts.SyntaxKind.ReadonlyKeyword);

function mutableValues(sources: readonly SourceFile[]): string[] {
  return under(sources, 'src/domain/value_objects/').flatMap(source => descendants(source.syntax).flatMap(node => {
    if (ts.isClassDeclaration(node)) return [at(source, node) + ' class'];
    if ((ts.isPropertySignature(node) || ts.isIndexSignatureDeclaration(node)) && !isReadonly(node)) return [at(source, node) + ' mutable property'];
    if (ts.isMappedTypeNode(node) && node.readonlyToken?.kind !== ts.SyntaxKind.ReadonlyKeyword) return [at(source, node) + ' mutable mapped type'];
    if (ts.isArrayTypeNode(node) && !(ts.isTypeOperatorNode(node.parent) && node.parent.operator === ts.SyntaxKind.ReadonlyKeyword)) return [at(source, node) + ' mutable array'];
    return [];
  }));
}

test('value objects are immutable data, not classes', () => {
  assert.deepEqual(mutableValues(productionSources), []);
  const planted = plantedSources({
    'src/domain/value_objects/policy.ts': [
      'export class Score {}',
      'export interface Policy { limit: number; readonly sources: string[]; [name: string]: unknown }',
      'export type PerSource = { [key in Source]: number };',
      'export interface Fixed { readonly limit: number; readonly sources: readonly string[] }',
    ].join('\n'),
  });
  assert.deepEqual(mutableValues(planted).map(found => found.replace(/^.*:\d+ /, '')),
    ['class', 'mutable property', 'mutable array', 'mutable property', 'mutable mapped type']);
});

function unwrapped(expression: ts.Expression): ts.Expression {
  let inner = expression;
  while (ts.isAsExpression(inner) || ts.isSatisfiesExpression(inner) || ts.isParenthesizedExpression(inner)) inner = inner.expression;
  return inner;
}

function isFreeze(expression: ts.Expression): expression is ts.CallExpression {
  return ts.isCallExpression(expression) && expression.expression.getText() === 'Object.freeze';
}

// An object or array literal is mutable unless Object.freeze wraps it, and freezing is shallow, so a
// literal nested in a frozen one must be frozen too, and an instance created inside it is shared.
function unfrozenLiterals(expression: ts.Expression, nested = false): ts.Node[] {
  const value = unwrapped(expression);
  if (nested && ts.isNewExpression(value)) return [value];
  if (isFreeze(value)) {
    const argument = value.arguments[0] && unwrapped(value.arguments[0]);
    if (argument && ts.isObjectLiteralExpression(argument)) return argument.properties.flatMap(property =>
      ts.isPropertyAssignment(property) ? unfrozenLiterals(property.initializer, true) : []);
    if (argument && ts.isArrayLiteralExpression(argument)) return argument.elements.flatMap(element => unfrozenLiterals(element, true));
    return [];
  }
  return ts.isObjectLiteralExpression(value) || ts.isArrayLiteralExpression(value) ? [value] : [];
}

function moduleState(sources: readonly SourceFile[]): string[] {
  return under(sources, 'src/').flatMap(source => source.syntax.statements.filter(ts.isVariableStatement).flatMap(statement => {
    if (!(statement.declarationList.flags & ts.NodeFlags.Const)) return [at(source, statement) + ' let or var'];
    return statement.declarationList.declarations.flatMap(declaration => {
      const value = declaration.initializer && unwrapped(declaration.initializer);
      if (!value) return [];
      if (ts.isNewExpression(value)) return [at(source, declaration) + ' shared instance'];
      return unfrozenLiterals(value).map(found => at(source, found) + (ts.isNewExpression(found) ? ' shared instance' : ' unfrozen literal'));
    });
  }));
}

// A module is loaded once per page, so module state would be shared by every caller and every test.
test('plugin modules keep no mutable state at the top level', () => {
  assert.deepEqual(moduleState(productionSources), []);
  const planted = plantedSources({
    'src/presentation/lampa/views/state.ts': [
      'let count = 0;',
      'const seen = new Set<string>();',
      "const markers = { badge: 'x' } as const;",
      "const nested = Object.freeze({ list: ['a'], fixed: Object.freeze(['b']) });",
      "const fine = Object.freeze({ badge: 'x' }), alsoFine = 'y';",
      'const registry = Object.freeze({ cache: new Map<string, number>(), list: Object.freeze([new Set<string>()]) });',
    ].join('\n'),
  });
  assert.deepEqual(moduleState(planted), ['src/presentation/lampa/views/state.ts:1 let or var', 'src/presentation/lampa/views/state.ts:2 shared instance',
    'src/presentation/lampa/views/state.ts:3 unfrozen literal', 'src/presentation/lampa/views/state.ts:4 unfrozen literal',
    'src/presentation/lampa/views/state.ts:6 shared instance', 'src/presentation/lampa/views/state.ts:6 shared instance']);
});

function contractCode(sources: readonly SourceFile[]): string[] {
  return under(sources, 'src/application/contracts/').flatMap(source => source.syntax.statements
    .filter(node => !ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node))
    .map(node => at(source, node) + ' is not a type declaration'));
}

test('the public contract declares only types', () => {
  assert.deepEqual(contractCode(productionSources), []);
  const planted = plantedSources({
    'src/application/contracts/poster.ts': "export interface Plan { readonly id: string }\nexport type Id = string;\nexport const empty = '';\nexport function plan() {}\n",
  });
  assert.deepEqual(contractCode(planted), ['src/application/contracts/poster.ts:3 is not a type declaration', 'src/application/contracts/poster.ts:4 is not a type declaration']);
});

// The names a source uses in code, not in comments or strings.
const identifiers = (sources: readonly SourceFile[]) =>
  new Set(sources.flatMap(source => descendants(source.syntax).filter(ts.isIdentifier).map(node => node.text)));

const contractTests = plantedSources(Object.fromEntries(readdirSync(join(root, 'tests/integration'), { recursive: true, encoding: 'utf8' })
  .filter(name => name.endsWith('_contract.test.ts'))
  .map(name => ['tests/integration/' + name, readFileSync(join(root, 'tests/integration', name), 'utf8')])));

// An adapter that implements a port must pass the same contract as every other implementation.
function untestedPorts(sources: readonly SourceFile[], tests: readonly SourceFile[]): string[] {
  const ports = under(sources, 'src/application/ports/').flatMap(source => source.syntax.statements
    .filter(ts.isInterfaceDeclaration).map(node => node.name.text));
  const adapters = identifiers(sources.filter(source => /^src\/(?:infrastructure\/|bootstrap[.]ts$)/.test(source.path)));
  const tested = identifiers(tests);
  return ports.filter(port => adapters.has(port) && !tested.has(port));
}

test('every port with an adapter has a contract test', () => {
  assert.deepEqual(untestedPorts(productionSources, contractTests), []);
  const planted = plantedSources({
    'src/application/ports/system/clock.ts': 'export interface Clock { now(): number }\nexport interface Pager { page(): void }\nexport interface Idle { wait(): void }',
    'src/infrastructure/system/clock.ts': 'export const clock: Clock = { now: () => 0 };\nexport const pager: Pager = { page() {} };',
  });
  const tests = plantedSources({
    'tests/integration/clock_contract.test.ts': "import type { Clock } from 'x';\n// Pager is covered elsewhere.\nconst name = 'Pager';",
  });
  assert.deepEqual(untestedPorts(planted, tests), ['Pager']);
});

// A rule of a repository check returns findings; only report.ts prints, and only commands read the
// process or the runtime. No check reaches them through globalThis, and a rule reads no files
// through TypeScript's `sys`.
function checkEffects(sources: readonly SourceFile[]): string[] {
  return under(sources, 'scripts/checks/').flatMap(source => descendants(source.syntax).flatMap(node => {
    const reporter = source.path === 'scripts/checks/report.ts';
    const command = reporter || /\/check_[^/]+[.]ts$/.test(source.path);
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'sys' && !command) return [at(source, node.name) + ' sys'];
    if (!ts.isIdentifier(node) || (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) return [];
    if (node.text === 'globalThis') return [at(source, node) + ' globalThis'];
    if (node.text === 'console' && !reporter) return [at(source, node) + ' console'];
    if ((node.text === 'process' || node.text === 'Bun') && !command) return [at(source, node) + ' ' + node.text];
    return [];
  }));
}

test('repository check rules print nothing and read no process state', () => {
  assert.deepEqual(checkEffects(productionSources), []);
  const planted = plantedSources({
    'scripts/checks/links/rule.ts': 'export const run = () => { console.log(process.argv, Bun.argv); globalThis.console.log(1); ts.sys.readFile("x"); };',
    'scripts/checks/links/check_links.ts': 'process.exit(Bun.argv.length);\nconsole.log(1);',
    'scripts/checks/report.ts': 'export const report = () => { console.log(1); process.exitCode = 1; };',
  });
  assert.deepEqual(checkEffects(planted).map(found => found.replace(/:\d+ /, ' ')), [
    'scripts/checks/links/rule.ts console', 'scripts/checks/links/rule.ts process', 'scripts/checks/links/rule.ts Bun',
    'scripts/checks/links/rule.ts globalThis', 'scripts/checks/links/rule.ts sys', 'scripts/checks/links/check_links.ts console',
  ]);
});
