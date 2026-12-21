import { suitesFor, visualDirectory } from '../../testing/suite_registry';

const modules = /^tests\/integration\/(?:architecture\/(?:thresholds|source_files|typed_program)|application\/core|browser\/lampa\/(?:endurance|live_downloads))[.]ts$/;
const fixture = /^tests\/fixtures\/\w+\/[a-z][a-z0-9]*(?:_[a-z0-9]+)*[.](?:ts|html)$/;
const baseline = new RegExp('^' + visualDirectory + '/baselines/(?:darwin|linux)/[a-z0-9_-]+[.]png$');
const specification = /\/[a-z][a-z0-9]*(?:_[a-z0-9]+)*[.](?:test|pw)[.]ts$/;

export function namingProblems(files: readonly string[]): string[] {
  return files.filter(file => file.startsWith('tests/') &&
    !modules.test(file) && !fixture.test(file) && !baseline.test(file) &&
    !(specification.test(file) && suitesFor(file).length === 1));
}
