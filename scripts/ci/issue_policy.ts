import { checkOrder, sections, visibleLines } from './contribution_sections';

interface Field {
  type: string;
  attributes: { label: string; options?: string[] };
  validations?: { required?: boolean };
}

export interface IssueForm {
  type: string;
  labels: string[];
  body: Field[];
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function name(value: unknown) {
  return object(value) ? value.name : value;
}

function checkFields(body: string, form: IssueForm) {
  const fields = form.body.filter(field => field.type !== 'markdown');
  const lines = visibleLines(body);
  const first = lines.find(line => line.trim());
  if (!first?.startsWith('### ')) {
    throw Error('Start with a form heading and use #### for nested notes');
  }
  const answers = sections(lines, '###');
  checkOrder(answers, fields.map(field => field.attributes.label));
  for (const { attributes: { label, options }, validations } of fields) {
    const answer = answers.get(label);
    if (!answer?.length) {
      if (validations?.required) throw Error('Complete the ### ' + label + ' section');
    } else if (options && !options.includes(answer.join('\n').trim())) {
      throw Error('Choose a listed value for ' + label);
    }
  }
}

// Accept a GitHub create payload and a REST response. Only the latter can verify a linked number.
export function checkIssue(input: unknown, forms: IssueForm[], expected?: string) {
  if (!object(input) || 'pull_request' in input || (expected && input.number !== Number(expected))) {
    throw Error('Expected a repository issue');
  }
  if (typeof input.title !== 'string' || !input.title.trim() || typeof input.body !== 'string') {
    throw Error('Include a title and body');
  }
  const form = forms.find(f => f.type === name(input.type));
  if (!form) throw Error('Set the issue type to Bug, Feature or Task');
  const labels = Array.isArray(input.labels) ? input.labels.map(name) : [];
  if (!form.labels.every(label => labels.includes(label))) throw Error('Include label ' + form.labels.join(', '));
  if (forms.some(other => other !== form && other.labels.some(label => labels.includes(label)))) {
    throw Error('Use only the classification label for the selected form');
  }
  checkFields(input.body, form);
}
