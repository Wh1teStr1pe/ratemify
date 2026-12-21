import { dirname } from 'node:path';
import { suiteDirectory, visualDirectory } from '../../testing/suite_registry';

const fixtures = /^tests\/fixtures\/(?:builders|fakes|browser)$/;
const baselines = new RegExp('^' + visualDirectory + '/baselines/(?:darwin|linux)$');
const generic = /\/(?:common|helpers?|utils?|support)(?:[./]|$)/;

export function structureProblems(files: readonly string[]): string[] {
  return files.filter(file => {
    if (/^(?:src\/tests|visual|support)\//i.test(file)) return true;
    if (/^(?:scripts|src)\//.test(file)) return /\/(?:common|helpers?|utils?)(?:\/|[.]ts$)/.test(file);
    if (!/^tests\//i.test(file)) return false;
    const directory = dirname(file);
    return generic.test(file) || !(suiteDirectory(directory) || fixtures.test(directory) || baselines.test(directory));
  });
}
