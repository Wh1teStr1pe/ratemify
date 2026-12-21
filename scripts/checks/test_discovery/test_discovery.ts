import { suitesFor, testCandidate } from '../../testing/suite_registry';

export function discoveryProblems(files: readonly string[], owners = suitesFor): string[] {
  return files.filter(file => testCandidate(file) && owners(file).length !== 1);
}
