import { dirname, join, relative } from 'node:path';
import ts from 'typescript';
import { productionSources, root } from './source_files';

// A type-checked program and the repository-relative path of each of its files.
export interface TypedProgram {
  readonly checker: ts.TypeChecker;
  // The program's own files under a repository-relative prefix, without the TypeScript libraries.
  files(prefix: string): readonly ts.SourceFile[];
  path(file: ts.SourceFile): string;
}

const options: ts.CompilerOptions = {
  strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, noEmit: true,
  target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.es2020.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], types: [], skipLibCheck: true,
};

function typed(program: ts.Program, base: string, names: readonly string[]): TypedProgram {
  const own = new Set(names);
  const path = (file: ts.SourceFile) => relative(base, file.fileName);
  return {
    checker: program.getTypeChecker(),
    files: prefix => program.getSourceFiles().filter(file => own.has(file.fileName) && path(file).startsWith(prefix)),
    path,
  };
}

let production: TypedProgram | undefined;

// The production sources of the plugin, checked once per test run.
export function productionProgram(): TypedProgram {
  const names = productionSources.filter(source => source.path.startsWith('src/')).map(source => join(root, source.path));
  production ??= typed(ts.createProgram(names, options), root, names);
  return production;
}

// A program over in-memory files keyed by repository-relative path, for a planted violation.
export function fixtureProgram(files: Readonly<Record<string, string>>): TypedProgram {
  const base = '/fixture';
  const texts = new Map(Object.entries(files).map(([path, text]) => [join(base, path), text]));
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, language) => {
    const text = texts.get(name);
    return text === undefined ? getSourceFile(name, language) : ts.createSourceFile(name, text, language, true);
  };
  const fileExists = host.fileExists.bind(host);
  host.fileExists = name => texts.has(name) || fileExists(name);
  const readFile = host.readFile.bind(host);
  host.readFile = name => texts.get(name) ?? readFile(name);
  const directoryExists = host.directoryExists?.bind(host);
  host.directoryExists = name => [...texts.keys()].some(path => dirname(path).startsWith(name)) || (directoryExists?.(name) ?? false);
  const names = [...texts.keys()];
  const program = ts.createProgram(names, options, host);
  const errors = ts.getPreEmitDiagnostics(program).filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error);
  if (errors.length > 0) throw new Error('fixture does not compile: ' + ts.flattenDiagnosticMessageText(errors[0]!.messageText, '\n'));
  return typed(program, base, names);
}
