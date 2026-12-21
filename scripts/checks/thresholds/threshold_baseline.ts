import ts from 'typescript';
import type { ChangeSet } from '../change_set';

const thresholdsPath = 'tests/integration/architecture/thresholds.ts';
const legacyPath = 'src/tests/support/architecture_thresholds.ts';

// The architecture thresholds: top-level exported constants initialised with a number literal,
// read from the syntax tree so comments and formatting cannot hide or fake one.
export function thresholdsIn(text: string): Map<string, number> {
  const source = ts.createSourceFile('thresholds.ts', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const thresholds = new Map<string, number>();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    if (!statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer && ts.isNumericLiteral(declaration.initializer)) {
        thresholds.set(declaration.name.text, Number(declaration.initializer.text));
      }
    }
  }
  return thresholds;
}

// A threshold is a baseline: it may only go down. Returns each raised or removed threshold.
export function raisedThresholds(committed: string | null, staged: string): string[] {
  if (committed === null) return [];
  const next = thresholdsIn(staged);
  return [...thresholdsIn(committed)].flatMap(([name, value]) => {
    const now = next.get(name);
    if (now === undefined) return [name + ': removed'];
    return now > value ? [name + ': ' + value + ' -> ' + now] : [];
  });
}

// The thresholds a change raises or removes. Deleting or renaming the file removes them all.
export function thresholdProblems(set: ChangeSet): string[] {
  const current = set.before(thresholdsPath);
  // Compare across the move and still replay pre-migration commits on push.
  if (current !== null) return raisedThresholds(current, set.after(thresholdsPath) ?? '');
  return raisedThresholds(set.before(legacyPath), set.after(thresholdsPath) ?? set.after(legacyPath) ?? '');
}
