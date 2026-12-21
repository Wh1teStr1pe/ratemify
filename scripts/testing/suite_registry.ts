import { dirname } from 'node:path';

export const visualDirectory = 'tests/integration/browser/visual_regression';
const suites = {
  unit: /^tests\/unit\/(?:domain|application\/(?:mappers|ports|session|use_cases)|presentation|scripts|types)$/,
  integration: /^tests\/integration\/(?:application|presentation|infrastructure(?:\/(?:cub|indexeddb))?|scripts\/(?:checks|build|delivery|documentation))$/,
  architecture: /^tests\/integration\/architecture$/,
  browser: /^tests\/integration\/browser\/(?:site|lampa)$/,
  'visual-regression': new RegExp('^' + visualDirectory + '$'),
};

export type Suite = keyof typeof suites;
const names = Object.keys(suites) as Suite[];
export const suiteDirectory = (directory: string) => names.some(name => suites[name].test(directory));
export const testCandidate = (file: string) => /(?:^|[/._])(?:test|spec|pw)\.[cm]?[jt]sx?$/i.test(file);

export function suitesFor(file: string): Suite[] {
  return names.filter(name => suites[name].test(dirname(file)) &&
    file.endsWith(name === 'visual-regression' ? '.pw.ts' : '.test.ts'));
}
