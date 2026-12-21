import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brokenLinks, existingPaths, headingAnchors } from '../../../scripts/checks/doc_links/broken_links';

test('heading anchors follow the GitHub rules', () => {
  const text = '# Where code belongs\n## 0001. Route presentation: a contract!\n## A_b and Café\n## See [the guide](guide.md) and `code`\n## Closed ##\n## Dup\n## Dup\n```\n# not a heading\n```\n';
  assert.deepEqual([...headingAnchors(text)],
    ['where-code-belongs', '0001-route-presentation-a-contract', 'a_b-and-café', 'see-the-guide-and-code', 'closed', 'dup', 'dup-1']);
});

test('missing files and anchors are broken, while web links, existing files and anchors are not', () => {
  const documents = new Map([
    ['docs/guide.md', '# Guide\n\n## Where code belongs\n\nSee [layers](layers.md#where-code-belongs), [here](#where-code-belongs), [web](https://example.com/x.md), [script](../scripts/run.sh) and [empty](#).\n[gone](missing.md) and [bad anchor](#nowhere) and [bad target anchor](layers.md#nowhere).\n'],
    ['docs/layers.md', '# Layers\n\n## Where code belongs\n'],
  ]);
  const exists = (path: string) => documents.has(path) || path === 'scripts/run.sh';
  assert.deepEqual(brokenLinks(documents, exists).map(link => link.target), ['missing.md', '#nowhere', 'layers.md#nowhere']);
});

test('titles, angle brackets, queries, escapes, references and HTML links are checked', () => {
  const documents = new Map([['README.md', [
    '[t](gone-title.md "Title") [a](<gone angle.md>) [q](README.md?plain=1) [e](my%20file.md) [h](//example.com/x)',
    '[ref][r] <a href="gone-html.md">x</a>', '', '[r]: gone-ref.md', '',
  ].join('\n')]]);
  const exists = (path: string) => path === 'README.md' || path === 'my file.md';
  assert.deepEqual(brokenLinks(documents, exists).map(link => link.target), ['gone-title.md', 'gone angle.md', 'gone-html.md', 'gone-ref.md']);
});

test('links inside code are not links', () => {
  const documents = new Map([['README.md', 'Run `[x](nowhere.md)` and ``[z](nowhere.md)``\n\n```md\n[y](nowhere.md)\n```\n~~~\n[w](nowhere.md)\n~~~\n']]);
  assert.deepEqual(brokenLinks(documents, () => false), []);
});

test('headings with HTML, reference links, list or quote markers and CRLF line ends have GitHub anchors', () => {
  const text = '## <span>HTML</span> tag\r\n## [ref][r] text\r\n- ## In a list\r\n> ## Quoted\r\n';
  assert.deepEqual([...headingAnchors(text)], ['html-tag', 'ref-text', 'in-a-list', 'quoted']);
});

test('a leading slash starts at the repository root, and parentheses can be part of a file name', () => {
  const documents = new Map([['docs/x/guide.md', '[root](/docs/x/a.md) [gone](/docs/a.md) [paren](b(1).md) [gone paren](c(1).md)\n']]);
  const exists = (path: string) => path === 'docs/x/a.md' || path === 'docs/x/b(1).md';
  assert.deepEqual(brokenLinks(documents, exists).map(link => link.target), ['/docs/a.md', 'c(1).md']);
});

test('a file name that is not valid percent-encoding is checked as written', () => {
  const documents = new Map([['README.md', '[ok](100%.md) [gone](50%.md)\n']]);
  assert.deepEqual(brokenLinks(documents, path => path === '100%.md').map(link => link.target), ['50%.md']);
});

test('src and href attributes in any quotes or none are links', () => {
  const documents = new Map([['README.md', "<img src='gone-img.png'> <a href=gone-bare.md>x</a> <img alt=\"x\" src=\"ok.png\">\n"]]);
  assert.deepEqual(brokenLinks(documents, path => path === 'ok.png').map(link => link.target), ['gone-img.png', 'gone-bare.md']);
});

test('a directory exists when it holds a file in the index', () => {
  const paths = existingPaths(['docs/adr/0001-x.md', 'README.md']);
  assert.deepEqual([...paths].sort(), ['README.md', 'docs', 'docs/adr', 'docs/adr/0001-x.md']);
  const documents = new Map([['README.md', '[adr](docs/adr) [slash](docs/adr/) [none](docs/none)\n']]);
  assert.deepEqual(brokenLinks(documents, path => paths.has(path)).map(link => link.target), ['docs/none']);
});

test('a fence closes only with its own character and at least its length', () => {
  const documents = new Map([['README.md', '````\n```\n[a](gone-a.md)\n````\n```\n~~~\n[b](gone-b.md)\n```\n[c](gone-c.md)\n']]);
  assert.deepEqual(brokenLinks(documents, () => false).map(link => link.target), ['gone-c.md']);
});

test('an empty anchor on another document is no anchor', () => {
  const documents = new Map([['docs/a.md', '[b](b.md#)\n'], ['docs/b.md', '# B\n']]);
  assert.deepEqual(brokenLinks(documents, path => documents.has(path)), []);
});

test('single-quoted and parenthesized titles, multi-line tags, srcset and poster are links', () => {
  const documents = new Map([['README.md', [
    "[s](gone-single.md 'Title') [p](gone-paren.md (Title))",
    '<a', ' href="gone-multiline.md">x</a>',
    '<img srcset="gone-small.png 1x, gone-large.png 2x"> <video poster="gone-poster.png"></video>', '',
  ].join('\n')]]);
  assert.deepEqual(brokenLinks(documents, path => path === 'README.md').map(link => link.target),
    ['gone-single.md', 'gone-paren.md', 'gone-multiline.md', 'gone-small.png', 'gone-large.png', 'gone-poster.png']);
});

test('a reference to an undefined label is broken, and a definition inside a list item counts', () => {
  const documents = new Map([['README.md', [
    '[full][nope] [collapsed][] [ok][Defined  Label] [listed][r] [tools] in prose',
    '', '[defined label]: README.md', '- [r]: gone-listed.md', '',
  ].join('\n')]]);
  assert.deepEqual(brokenLinks(documents, path => path === 'README.md').map(link => link.target),
    ['[nope]', '[collapsed]', 'gone-listed.md']);
});

test('anchors drop emphasis and decode entities and percent-encoding like GitHub', () => {
  const target = '# Use _emphasis_ here\n## A &amp; b\n## Café\n## snake_case stays\n';
  assert.deepEqual([...headingAnchors(target)], ['use-emphasis-here', 'a--b', 'café', 'snake_case-stays']);
  const documents = new Map([['README.md', '[a](t.md#use-emphasis-here) [b](t.md#a--b) [c](t.md#caf%C3%A9) [d](t.md#use-_emphasis_-here)\n'], ['t.md', target]]);
  assert.deepEqual(brokenLinks(documents, path => documents.has(path)).map(link => link.target), ['t.md#use-_emphasis_-here']);
});

test('an absolute or root path ends the walk up its directories', () => {
  assert.deepEqual([...existingPaths(['/abs/dir/a.md', 'docs/b.md'])].sort(), ['/', '/abs', '/abs/dir', '/abs/dir/a.md', 'docs', 'docs/b.md']);
});

test('hyphens in a heading stay in its anchor, one per hyphen', () => {
  assert.deepEqual([...headingAnchors('# Pre-commit hooks\n## A - B\n## --flag\n')], ['pre-commit-hooks', 'a---b', '--flag']);
});

test('footnotes, a bracketed word in a paragraph and an index after a word are no links', () => {
  const documents = new Map([['README.md', [
    'A claim.[^1] Code like arr[i][j] in prose.',
    'Status of the plan:',
    '[WIP]: still open',
    '',
    '[^1]: A footnote with words.',
    '[real]: gone.md',
  ].join('\n')]]);
  assert.deepEqual(brokenLinks(documents, path => path === 'README.md').map(link => link.target), ['gone.md']);
});

test('the repository root is a directory a link can name', () => {
  const documents = new Map([['README.md', '[a](./) [b](/) [c](.) [d](docs/) [e](./README.md)\n']]);
  assert.deepEqual(brokenLinks(documents, path => path === 'README.md').map(link => link.target), ['docs/']);
});

test('HTML ids and names, setext headings and #top are anchors, and repeats are numbered like GitHub', () => {
  const target = '<a name="named"></a>\n<p id="kept">x</p>\n\nSetext title\n============\n\nSecond one\n---\n\n---\n';
  assert.deepEqual([...headingAnchors(target)], ['setext-title', 'second-one']);
  const documents = new Map([['README.md', '[a](#named) [b](#kept) [c](#setext-title) [d](#top) [e](#gone)\n'], ['docs/x.md', target]]);
  assert.deepEqual(brokenLinks(new Map([...documents].map(([path, text]) => [path, path === 'README.md' ? text.replace(/\(#/g, '(docs/x.md#') : text])),
    path => documents.has(path)).map(link => link.target), ['docs/x.md#gone']);
  assert.deepEqual([...headingAnchors('# Dup\n# Dup\n# Dup-1\n')], ['dup', 'dup-1', 'dup-1-1']);
});

test('a definition starts a block after a heading, a break, HTML or a fence, as after a blank line', () => {
  for (const before of ['# H', 'H\n===', '---', '<!-- c -->', '```\ncode\n```']) {
    const documents = new Map([['README.md', before + '\n[a]: gone.md\n\n[t][a]\n']]);
    assert.deepEqual(brokenLinks(documents, path => path === 'README.md').map(link => link.target), ['gone.md'], before);
  }
});

test('a setext heading takes its whole paragraph, also in a quote, and front matter and a list item are no heading', () => {
  assert.deepEqual([...headingAnchors('foo\nbar\n---\n\n> quoted\n> ===\n\n- item\n---\n')], ['foo-bar', 'quoted']);
  assert.deepEqual([...headingAnchors('---\ntitle: x\n---\n\n# Body\n')], ['body']);
});

test('HTML inside code or a comment gives no anchor', () => {
  const target = 'Write `<a id="code"></a>` here.\n<!-- <a id="hidden"></a>\n<a id="also"></a> -->\n<a id="real"></a>\n';
  const documents = new Map([['README.md', '[a](x.md#code) [b](x.md#hidden) [c](x.md#also) [d](x.md#real)\n'], ['x.md', target]]);
  assert.deepEqual(brokenLinks(documents, path => documents.has(path)).map(link => link.target), ['x.md#code', 'x.md#hidden', 'x.md#also']);
});
