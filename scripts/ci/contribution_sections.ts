import { prose } from '../checks/doc_links/markdown_prose';

export function visibleLines(body: string) {
  return prose(body.replace(/<!--[\s\S]*?(?:-->|$)/g, ' '));
}

export function placeholder(text: string) {
  return /^(?:tbd|todo)(?:\b|$)|^(?:n\/a|\.\.\.|…|_no response_|- \[ \])$/i.test(text.trim()) ||
    ['Explain the user-visible outcome and any compatibility impact.',
      'describe the observed failure.', 'name the checks that passed.'].includes(text.trim());
}

// Ignore quoted or indented examples. Child headings do not introduce new form fields.
export function sections(lines: string[], level: '##' | '###') {
  const result = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of lines) {
    if (/^(?: {4}|\t| {0,3}>)/.test(line)) continue;
    const text = line.trim();
    const marker = /^(#{1,6})(?:\s|$)/.exec(text)?.[1];
    if (marker === level) {
      const heading = text.slice(level.length).trim();
      if (result.has(heading)) throw Error('Duplicate section');
      current = [];
      result.set(heading, current);
    } else if (marker) {
      if (marker.length < level.length) throw Error('Use the template heading levels');
    } else if (text && !placeholder(text)) current?.push(line);
  }
  return result;
}

export function checkOrder(content: Map<string, string[]>, headings: string[]) {
  let previous = -1;
  for (const heading of content.keys()) {
    const index = headings.indexOf(heading);
    // Never echo arbitrary issue headings into workflow logs.
    if (index < 0) throw Error('Unknown section. Use the template headings.');
    if (index <= previous) throw Error('Follow the template order for ' + heading);
    previous = index;
  }
}
