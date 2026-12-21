import { trackedFiles } from '../repository_files';
import { report } from '../report';
import { namingProblems } from './test_naming';

report('Test naming', namingProblems(trackedFiles('.')));
