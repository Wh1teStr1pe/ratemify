import { readFileSync } from 'node:fs';
import { validateIssue } from './issue_input';

validateIssue(readFileSync(0, 'utf8'));
