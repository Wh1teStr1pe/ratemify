import { basename } from 'node:path';
import { writes, writtenAdrLines, type ChangeSet } from '../change_set';

const statusLine = /^Status: /;
// Any line that names a status, however it is written.
const anyStatus = /^\W*status\W*:/i;
const validStatus = /^Status: (?:Proposed|Accepted|Superseded by \[\d{4}\]\(\d{4}-[^)]+[.]md\))(?:, .+)?$/;
// Accepted and superseded ADRs are settled; only a proposed one may still change.
const settled = /^\W*status\W*:\W*(?:accepted|superseded)/im;
const decisionRecord = /^\d{4}-.+[.]md$/;
const supersededBy = /^Status: Superseded by \[(\d{4})\]\(\1-[a-z0-9-]+[.]md\)$/;
// What a status may gain: links to ADRs joined by the words the index uses, and nothing else.
const amendments = /^(?:(?:, amended by |, then by |, | and )\[(\d{4})\]\(\1-[a-z0-9-]+[.]md\))+$/;
const adrLinks = (line: string) => [...line.matchAll(/\]\((\d{4}-[^)]+[.]md)\)/g)].map(match => match[1]!);

// What a change says about the ADRs a status may link.
export interface AmendmentRecords {
  // Whether an ADR with this file name exists after the change.
  exists(name: string): boolean;
  // Whether the change adds or edits an ADR, other than the one whose status changes, whose new
  // lines name both that ADR and the linked one. The linked ADR itself counts when it does.
  explains(name: string): boolean;
}

// A status line may gain links to the ADRs that amend it, or become "Superseded by [NNNN](...)".
// Each new link names an ADR that exists, and the change records why: it adds or edits the linked
// ADR or another one, which names both this ADR and the linked one.
function statusChangeProblem(before: string, after: string, records: AmendmentRecords): string | null {
  const gained = after.startsWith(before) && amendments.test(after.slice(before.length));
  if (!gained && !supersededBy.test(after)) {
    return 'the status may only gain ", amended by [NNNN](NNNN-name.md)" and further links, or become "Superseded by [NNNN](NNNN-name.md)"';
  }
  const links = adrLinks(after).filter(link => !before.includes(link));
  if (links.length === 0) return 'a status change names the ADR that amends or supersedes it';
  const missing = links.filter(link => !records.exists(link));
  if (missing.length > 0) return 'the status links a missing ADR: ' + missing.join(', ');
  const unexplained = links.filter(link => !records.explains(link));
  return unexplained.length > 0
    ? 'the status links ' + unexplained.join(', ') + ', but the change neither adds nor edits it, nor another ADR, naming both'
    : null;
}

// An accepted ADR is never rewritten, renamed or removed; a later ADR supersedes or amends it.
// Only its status line may change, to link that ADR. `after` is null for a removed or renamed ADR.
// Returns why a change is forbidden, or null.
export function forbiddenAdrChange(before: string | null, after: string | null, records: AmendmentRecords): string | null {
  if (before === null || !settled.test(before)) return null;
  if (after === null) return 'an accepted ADR cannot be removed or renamed; supersede it with a new ADR';
  const old = before.split('\n');
  const next = after.split('\n');
  for (let index = 0; index < Math.max(old.length, next.length); index++) {
    const was = old[index] ?? '';
    const now = next[index] ?? '';
    if (was === now) continue;
    const where = 'line ' + (index + 1) + ' of an accepted ADR changed: ';
    if (!statusLine.test(was) || !statusLine.test(now)) return where + 'record the change in a new ADR';
    const problem = statusChangeProblem(was, now, records);
    if (problem) return where + problem;
  }
  return null;
}

// Why an ADR's status is not one line in the documented form, or null.
export function adrStatusProblem(text: string): string | null {
  const lines = text.split('\n').filter(line => anyStatus.test(line));
  if (lines.length !== 1) return 'an ADR has exactly one status line; found ' + lines.length;
  return validStatus.test(lines[0]!) ? null
    : 'the status reads "Status: Proposed", "Status: Accepted" or "Status: Superseded by [NNNN](NNNN-name.md)", optionally followed by ", <note>"';
}

// An ADR read with LF line ends, so a CRLF file has the same lines.
const lf = (text: string | null) => text && text.replace(/\r\n/g, '\n');

// An amended record can follow a Git rename out of src/tests. Only the exact
// Markdown destination changes. Labels, decisions and amendment checks stay frozen.
function movedTestLinks(set: ChangeSet, before: string, after: string): string {
  const status = (text: string) => text.split('\n').find(line => statusLine.test(line));
  if (status(before) === status(after)) return before;
  const moves = new Map(set.changes('.').filter(change => change.status === 'R' &&
    /^tests\/[a-z0-9_/]+(?:[.]test)?[.]ts$/.test(change.path)).map(change => [change.previous, change.path]));
  return before.replace(/\]\(\.\.\/\.\.\/(src\/tests\/[a-z0-9_/.]+[.]ts)\)/g,
    (link: string, file: string) => moves.has(file) ? '](../../' + moves.get(file) + ')' : link);
}

// The ADR problems of a change: a new or changed ADR has a valid status, and a settled one keeps its body.
export function acceptedAdrProblems(set: ChangeSet): string[] {
  const adrs = new Set(set.filesIn('docs/adr').map(path => basename(path)));
  const changes = set.changes('docs/adr');
  const written = changes.filter(change => writes(change) && decisionRecord.test(basename(change.path)));
  const names = (text: string, number: string) => new RegExp('\\b' + number + '\\b').test(text);
  // Whether an ADR the change writes, other than `amended`, names both `amended` and `link` in the
  // lines it writes, outside its status.
  const explains = (amended: string, link: string) => written.some(change => {
    const text = writtenAdrLines(set, change.path);
    return basename(change.path) !== amended && names(text, amended.slice(0, 4)) && names(text, link.slice(0, 4));
  });
  return changes.flatMap(change => {
    const problems: string[] = [];
    const after = writes(change) ? lf(set.after(change.path)) : null;
    if (after !== null && decisionRecord.test(basename(change.path))) {
      const status = adrStatusProblem(after);
      if (status) problems.push(change.path + ': ' + status);
    }
    const committed = change.previous ?? change.path;
    if (change.status !== 'A' && decisionRecord.test(basename(committed))) {
      const removed = change.status === 'D' || change.status === 'R';
      const records = { exists: (name: string) => adrs.has(name), explains: (name: string) => explains(basename(committed), name) };
      const previous = lf(set.before(committed));
      const original = previous && after ? movedTestLinks(set, previous, after) : previous;
      const reason = forbiddenAdrChange(original, removed ? null : after, records);
      if (reason) problems.push(committed + ': ' + reason);
    }
    return problems;
  });
}
