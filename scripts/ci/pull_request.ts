import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { validateIssue } from './issue_input';
import { checkProposal, repository } from './pull_policy';

function issueExists(number: string) {
  const response = spawnSync('gh', ['api', 'repos/' + repository + '/issues/' + number], {
    encoding: 'utf8', timeout: 15_000,
  });
  if (response.status !== 0) return false;
  validateIssue(response.stdout, number);
  return true;
}

const { AUTHOR, HEAD_REPO, BRANCH, TITLE, BODY, HISTORY } = process.env;
if (!AUTHOR || !HEAD_REPO || !BRANCH || !TITLE || !HISTORY) throw Error('Missing PR event metadata');
const template = readFileSync('.github/pull_request_template.md', 'utf8');
checkProposal({ template, author: AUTHOR, head: HEAD_REPO, branch: BRANCH, title: TITLE, body: BODY ?? '', history: HISTORY }, issueExists);
