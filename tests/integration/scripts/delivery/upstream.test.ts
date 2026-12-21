import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const base = '1'.repeat(40);
const head = '2'.repeat(40);
const blob = '3'.repeat(40);
const bytes = Buffer.from('script\u0000\n');
const digest = createHash('sha256').update(bytes).digest('hex');
const other = '4'.repeat(64);

const fonts = ['', '-Light', '-SemiBold', '-Bold'].flatMap(weight =>
  ['woff', 'ttf', 'eot'].map(extension => 'fonts/SegoeUI/SegoeUI' + weight + '.' + extension));
const navigator = 'vender/navigator/navigator.js';
const lampaPaths = ['app.min.js', 'css/app.css', 'index.html', navigator, ...fonts];
const link = 'https://lampaplugins.github.io/store/cardify.js';
const catalog = 'extensions.json#Cardify.link';
const cardify = { name: 'Cardify', link };

const catalogBlob = '5'.repeat(40);
const changedBlob = '6'.repeat(40);

function store(mode: string) {
  const cases: Record<string, unknown[]> = {
    missing: [], duplicate: [cardify, cardify], 'no-link': [{ name: 'Cardify' }],
    moved: [{ ...cardify, link: 'https://new-host.example/next.js' }],
    unrelated: [{ name: 'Other', link: 'https://other.example' }, { ...cardify, version: '2' }],
  };
  return JSON.stringify({ secuses: true, results: [{ results: cases[mode] ?? [cardify] }] });
}

function snapshot(name: string, mode: string) {
  const paths = name === 'lampa' ? lampaPaths : ['cardify.js', 'extensions.json'];
  const tree = paths.filter(path => mode !== 'partial' || path !== 'css/app.css').map(path =>
    ({ path, type: 'blob', mode: '100644', sha: path === 'extensions.json' ? catalogBlob : path === mode ? changedBlob : blob }));
  return JSON.stringify({ truncated: mode === 'truncated', tree });
}

function run(name: string, mode = 'match', summary = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'upstream-'));
  const output = join(cwd, 'summary');
  const config = join(cwd, '.github/ci/upstream-revisions.json');
  try {
    mkdirSync(join(cwd, '.github/ci'), { recursive: true });
    const data = JSON.stringify({
      lampa: { commit: base, files: Object.fromEntries(lampaPaths.map(path => [path, mode === 'css' && path === 'css/app.css' ? other : digest])) },
      cardify: { commit: base, files: { 'cardify.js': digest, [catalog]: createHash('sha256').update(link).digest('hex') } },
    });
    writeFileSync(config, data);
    writeFileSync(join(cwd, 'gh'), `#!/bin/sh
test "$1" = api || exit 1
case "$2" in
  repos/*/commits/main)
    case "$MODE" in
      offline) echo 'private failure' >&2; exit 1 ;;
      malformed) echo '::error::unsafe'; exit 0 ;;
    esac
    echo '${head}' ;;
  repos/*/git/trees/${head}?recursive=1)
    if [ "$MODE" = bad-tree ]; then echo '{'; exit 0; fi
    echo '${snapshot(name, mode)}' ;;
  repos/lampaplugins/store/git/blobs/${catalogBlob})
    if [ "$MODE" = catalog-offline ]; then exit 1; fi
    echo '${Buffer.from(mode === 'malformed-json' ? '{' : store(mode)).toString('base64')}' ;;
  repos/yumata/lampa/git/blobs/${changedBlob})
    echo '${Buffer.from('updated').toString('base64')}' ;;
  repos/*/git/blobs/${blob})
    if [ "$MODE" = empty ]; then exit 0; fi
    if [ "$MODE" = invalid ]; then echo 'YmFk!!'; exit 0; fi
    echo '${bytes.toString('base64')}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
    const env = { ...process.env, PATH: cwd + ':' + process.env.PATH, MODE: mode, GITHUB_STEP_SUMMARY: summary ? output : '' };
    const result = spawnSync(process.execPath, [resolve('scripts/ci/check_upstream.ts'), name], { cwd, env, encoding: 'utf8' });
    assert.equal(readFileSync(config, 'utf8'), data);
    return { ...result, summary: existsSync(output) ? readFileSync(output, 'utf8') : '' };
  } finally { rmSync(cwd, { force: true, recursive: true }); }
}

test('matching files stay green after unrelated commits, including binary content', () => {
  for (const id of ['lampa', 'cardify']) {
    const result = run(id);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.summary, /🟢/);
    assert.ok(result.summary.includes(digest));
    assert.doesNotMatch(result.stdout, /::warning/);
  }
  assert.match(run('cardify', 'match', false).stdout, /🟢/);
});

test('a CSS change alone warns and links the reviewed and observed revisions', () => {
  const result = run('lampa', 'css');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::warning.*css\/app.css/);
  assert.match(result.summary, /🟡/);
  assert.ok(result.summary.includes('yumata/lampa/compare/' + base + '...' + head));
  assert.ok(result.summary.includes(other) && result.summary.includes(digest));
});

test('missing, malformed and partial GitHub responses are non-blocking and never green', () => {
  for (const mode of ['offline', 'malformed', 'partial', 'empty', 'invalid', 'bad-tree', 'truncated']) {
    const result = run('lampa', mode);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /::warning/);
    assert.match(result.summary, /🟡/);
    assert.doesNotMatch(result.summary + result.stdout + result.stderr, /🟢|unsafe|private failure/);
  }
});

test('unknown monitor names fail before any external request', () => {
  assert.match(run('unknown').stderr, /Unknown upstream/);
});

for (const path of ['index.html', navigator, ...fonts]) {
  test('Daily flags an isolated change to ' + path, () => {
    const result = run('lampa', path);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('::' + path + ' changed'), path);
    assert.equal(result.stdout.match(/::warning/g)?.length, 1);
    assert.match(result.summary, /🟡/);
  });
}

test('the Cardify monitor ignores unrelated store edits and only compares the published link', () => {
  const unrelated = run('cardify', 'unrelated');
  assert.match(unrelated.summary, /🟢/);
  assert.ok(unrelated.summary.includes(catalog));
  const moved = run('cardify', 'moved');
  assert.equal(moved.status, 0);
  assert.ok(moved.stdout.includes('::' + catalog + ' changed'));
  assert.doesNotMatch(moved.summary + moved.stdout, /new-host/);
  assert.match(moved.summary, /cardify.js \| Unchanged/);
});

test('an absent, ambiguous or unreadable Cardify listing cannot pass as unchanged', () => {
  for (const mode of ['missing', 'duplicate', 'malformed-json', 'no-link', 'catalog-offline']) {
    const result = run('cardify', mode);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('::' + catalog + ' unavailable'), mode);
    assert.match(result.summary, /🟡/);
  }
});

test('one API outage emits one warning and identifies every unchecked file in the summary', () => {
  for (const mode of ['offline', 'truncated']) {
    const result = run('lampa', mode);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.match(/::warning/g)?.length, 1);
    for (const path of lampaPaths) assert.ok(result.summary.includes(path + ' | Unavailable'));
  }
});
