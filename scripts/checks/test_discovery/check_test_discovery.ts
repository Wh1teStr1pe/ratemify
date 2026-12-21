import { trackedFiles } from '../repository_files';
import { report } from '../report';
import { discoveryProblems } from './test_discovery';

report('Test discovery', discoveryProblems(trackedFiles('.')));
