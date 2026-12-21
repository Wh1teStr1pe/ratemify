import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { discoveryProblems } from '../checks/test_discovery/test_discovery';
import { namingProblems } from '../checks/test_naming/test_naming';
import { structureProblems } from '../checks/test_structure/test_structure';
import { suitesFor, testCandidate } from './suite_registry';

const selected = process.argv[2];
const paths = readdirSync('tests', { recursive: true, withFileTypes: true })
  .filter(entry => !entry.isDirectory()).map(entry => join(entry.parentPath, entry.name)).sort();
const problems = [...structureProblems(paths), ...namingProblems(paths), ...discoveryProblems(paths)];
if (problems.length) throw Error('Invalid test paths: ' + [...new Set(problems)].join(', '));

const groups: string[][] = [];
const units: string[] = [];
for (const file of paths.filter(testCandidate)) {
  const [suite] = suitesFor(file);
  if (suite === 'visual-regression') continue; // Playwright owns this suite.
  const fast = suite === 'unit' || suite === 'architecture' || file.startsWith('tests/integration/scripts/');
  if (selected === 'fast' ? !fast : selected && selected !== suite) continue;
  if (suite === 'unit') units.push('./' + file);
  else groups.push(['./' + file]);
}
if (units.length) groups.unshift(units);
if (!groups.length) throw Error('Empty test suite');

// Each integration file owns its process, browser state and report, independent of path depth.
for (const [index, group] of groups.entries()) {
  const args = ['test', '--timeout', '30000'];
  if (process.argv.includes('--junit')) {
    const dir = join('reports', selected!);
    mkdirSync(dir, { recursive: true });
    args.push('--reporter=junit', '--reporter-outfile=' + join(dir, index + '.xml'));
  }
  const result = spawnSync(process.execPath, [...args, ...group], { stdio: 'inherit' });
  if (result.status !== 0) process.exitCode = 1;
}
