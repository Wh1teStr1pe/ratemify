import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const root = fileURLToPath(new URL('../../../', import.meta.url));

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

export interface SourceFile {
  // Repository-relative path, for example src/domain/entities/rated_title.ts.
  readonly path: string;
  readonly text: string;
  readonly syntax: ts.SourceFile;
}

const parsed = (path: string, text: string): SourceFile =>
  ({ path, text, syntax: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true) });

// The production TypeScript of the plugin and of the repository checks, parsed once.
export const productionSources: readonly SourceFile[] = [...sources(join(root, 'src')), ...sources(join(root, 'scripts'))]
  .map(file => parsed(relative(root, file), readFileSync(file, 'utf8')));

// The TypeScript of the tests, parsed when a rule asks for it.
export function testSources(): readonly SourceFile[] {
  return readdirSync(join(root, 'tests'), { recursive: true, encoding: 'utf8' }).filter(path => path.endsWith('.ts'))
    .map(path => parsed(join('tests', path), readFileSync(join(root, 'tests', path), 'utf8')));
}

// Sources that plant a violation, keyed by repository-relative path, for proving that a rule can fail.
export function plantedSources(files: Readonly<Record<string, string>>): readonly SourceFile[] {
  return Object.entries(files).map(([path, text]) => parsed(path, text));
}

// Every node below a root, depth first.
export function descendants(node: ts.Node): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (child: ts.Node): void => { found.push(child); child.forEachChild(visit); };
  node.forEachChild(visit);
  return found;
}
