import { trackedFiles } from '../repository_files';
import { report } from '../report';
import { structureProblems } from './test_structure';

report('Test structure', structureProblems(trackedFiles('.')));
