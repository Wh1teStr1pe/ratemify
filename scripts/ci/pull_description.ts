import { checkOrder, placeholder, sections } from './contribution_sections';

export function checkDescription(body: string, issue: string | undefined, needsTests: boolean, template: string) {
  const content = sections(body.split('\n'), '##');
  for (const heading of ['Summary', 'Motivation', 'Changes', 'Verification']) {
    if (!content.get(heading)?.some(line => !line.trim().startsWith('- [ ]'))) throw Error('Complete the ## ' + heading + ' section');
  }
  if (issue && !content.get('Related issues')?.some(line =>
    new RegExp('^(Closes|Refs) #' + issue + '[ \\t]*$', 'i').test(line))) {
    throw Error('Link the issue under ## Related issues');
  }
  if (needsTests) {
    for (const prefix of ['Red before: ', 'Green after: ']) {
      if (!content.get('Verification')!.some(line => line.startsWith(prefix) &&
        /^\S/.test(line.slice(prefix.length)) && !placeholder(line.slice(prefix.length)))) {
        throw Error('Include ' + prefix + 'evidence under ## Verification');
      }
    }
  }
  checkOrder(content, [...sections(template.split('\n'), '##').keys()]);
}
