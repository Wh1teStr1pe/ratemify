// The caller supplies visible Markdown with comments and fenced examples removed.
function placeholder(text: string) {
  return /^(?:tbd|todo)(?:\b|$)|^- \[ \]|^(?:n\/a|\.\.\.|…|_no response_)$/i.test(text.trim()) ||
    ['Explain the user-visible outcome and any compatibility impact.',
      'describe the observed failure.', 'name the checks that passed.'].includes(text.trim());
}

function sections(body: string) {
  const result = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of body.split('\n')) {
    if (/^(?: {4}|\t| {0,3}>)/.test(line)) continue;
    const text = line.trim();
    if (/^#{1,6}(?:\s|$)/.test(text)) {
      current = undefined;
      if (text.startsWith('## ')) {
        const heading = text.slice(3).trim();
        if (result.has(heading)) throw Error('Duplicate section: ' + heading);
        current = [];
        result.set(heading, current);
      }
    } else if (text && !placeholder(text)) current?.push(line);
  }
  return result;
}

export function checkDescription(body: string, issue: string | undefined, needsTests: boolean) {
  const content = sections(body);
  for (const heading of ['Summary', 'Motivation', 'Changes', 'Verification']) {
    if (!content.get(heading)?.length) throw Error('Complete the ## ' + heading + ' section');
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
}
