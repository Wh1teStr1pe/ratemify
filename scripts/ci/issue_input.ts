import { readFileSync, readdirSync } from 'node:fs';
import { checkIssue, type IssueForm } from './issue_policy';

const yaml = (globalThis as unknown as { Bun: { YAML: { parse(text: string): unknown } } }).Bun.YAML;
const directory = '.github/ISSUE_TEMPLATE/';

function parse(text: string): unknown {
  try { return JSON.parse(text); }
  catch { throw Error('Invalid issue JSON'); }
}

export function validateIssue(text: string, expected?: string) {
  const forms = readdirSync(directory)
    .filter(file => file.endsWith('.yml') && file !== 'config.yml')
    .map(file => yaml.parse(readFileSync(directory + file, 'utf8')) as IssueForm);
  try { checkIssue(parse(text), forms, expected); }
  catch (error) { throw Error('Invalid issue. ' + String(error)); }
}
