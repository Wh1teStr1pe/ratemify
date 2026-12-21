import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const bundle = 'ratemify.js';
const digest = (data: string) => createHash('sha256').update(data).digest('hex');
function files(stableName = bundle) {
  const root = mkdtempSync(join(tmpdir(), 'ratings-pages-'));
  const published = join(root, 'site');
  for (const channel of ['preview', 'stable']) {
    const asset = channel === 'stable' ? stableName : bundle;
    mkdirSync(join(root, channel));
    writeFileSync(join(root, channel, asset), channel);
    writeFileSync(join(root, channel, asset + '.sha256'), digest(channel) + '  ' + asset + '\n');
    writeFileSync(join(root, channel, 'CHANGELOG.md'), 'changes for ' + channel);
    writeFileSync(join(root, channel, 'private.txt'), 'exclude');
  }
  return {
    published,
    run(tag?: string) {
      return spawnSync(process.execPath, ['scripts/release/site.ts', join(root, 'preview'), published,
        ...(tag ? [tag, join(root, 'stable')] : [])], { encoding: 'utf8' });
    },
    corrupt(channel: string) { writeFileSync(join(root, channel, channel === 'stable' ? stableName : bundle), 'changed'); },
    read(file: string) { return readFileSync(join(published, file), 'utf8'); },
    close() { rmSync(root, { force: true, recursive: true }); },
  };
}

test('the first preview never advertises an unpublished stable download', () => {
  const site = files();
  try {
    const run = site.run();
    assert.equal(run.status, 0, run.stderr);
    assert.equal(site.read('preview/' + bundle), 'preview');
    assert.ok(!existsSync(join(site.published, 'beta')));
    assert.equal(site.read('preview/' + bundle + '.sha256'), digest('preview') + '  ' + bundle + '\n');
    assert.ok(site.read('index.html').includes('/preview/' + bundle));
    assert.ok(!site.read('index.html').includes('/beta/' + bundle));
    assert.ok(!existsSync(join(site.published, bundle)));
    assert.doesNotMatch(site.read('index.html'), /data-channel="stable"/);
    assert.match(site.read('index.html'), /data-channel="preview"/);
  } finally { site.close(); }
});

test('a later preview preserves the released bytes and changelog, and copies only public files', () => {
  const site = files();
  try {
    const run = site.run('v1.0.0');
    assert.equal(run.status, 0, run.stderr);
    assert.equal(site.read(bundle), 'stable');
    assert.equal(site.read('preview/' + bundle), 'preview');
    assert.ok(!existsSync(join(site.published, 'beta')));
    assert.equal(site.read('preview/' + bundle + '.sha256'), digest('preview') + '  ' + bundle + '\n');
    assert.ok(site.read('index.html').includes('/preview/' + bundle));
    assert.ok(!site.read('index.html').includes('/beta/' + bundle));
    assert.equal(site.read('CHANGELOG.md'), 'changes for stable');
    assert.ok(!existsSync(join(site.published, 'private.txt')));
    assert.ok(!existsSync(join(site.published, 'preview/private.txt')));
    assert.match(site.read('index.html'), /v1\.0\.0/);
    assert.match(site.read('index.html'), /data-channel="stable"/);
  } finally { site.close(); }
});

test('tampering with either channel or passing a malformed tag fails before publication', () => {
  for (const fault of ['stable', 'preview', 'tag']) {
    const site = files();
    try {
      if (fault !== 'tag') site.corrupt(fault);
      const run = site.run(fault === 'tag' ? 'v1.0.0<script>' : 'v1.0.0');
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /Invalid release version|Checksum mismatch/);
      assert.ok(!existsSync(site.published));
    } finally { site.close(); }
  }
});

test('the first Ratemify preview serves the last immutable release with its new checksum filename', () => {
  for (const corrupt of [false, true]) {
    const site = files('poster-ratings.js');
    try {
      if (corrupt) site.corrupt('stable');
      const run = site.run('v1.2.0');
      if (corrupt) {
        assert.match(run.stderr, /Checksum mismatch/);
        assert.ok(!existsSync(site.published));
      } else {
        assert.equal(run.status, 0, run.stderr);
        assert.equal(site.read('ratemify.js'), 'stable');
        assert.equal(site.read('ratemify.js.sha256'), digest('stable') + '  ratemify.js\n');
        assert.equal(site.read('preview/ratemify.js'), 'preview');
        assert.ok(!existsSync(join(site.published, 'poster-ratings.js')));
      }
    } finally { site.close(); }
  }
});

test('Pages ships the shared brand, three approved posters and no build-only files', () => {
  const site = files();
  try {
    const run = site.run('v2.0.0');
    assert.equal(run.status, 0, run.stderr);
    const html = site.read('index.html');
    for (const asset of ['assets/brand/mark.svg', 'assets/brand/wordmark.svg',
      'posters/low-tide.webp', 'posters/eclipse.webp', 'posters/departure.webp']) {
      assert.ok(html.includes('"' + asset + '"'), asset);
      const source = asset.startsWith('assets/') ? asset : 'site/' + asset;
      assert.ok(readFileSync(join(site.published, asset)).equals(readFileSync(source)), asset);
    }
    assert.deepEqual(readdirSync(join(site.published, 'assets/brand')).sort(), ['mark.svg', 'wordmark.svg']);
    assert.ok(!existsSync(join(site.published, 'preview.png')));
    assert.doesNotMatch(html, /\.\.\/assets|\{\{version\}\}/);
  } finally { site.close(); }
});

test('both Pages builds exclude README screenshots and captions from the published site', () => {
  for (const tag of [undefined, 'v2.1.1']) {
    const site = files();
    try {
      assert.equal(site.run(tag).status, 0);
      assert.deepEqual(readdirSync(join(site.published, 'assets')), ['brand']);
      assert.ok(!existsSync(join(site.published, 'i18n')));
      assert.doesNotMatch(site.read('index.html'), /screenshots\/|"gallery"|\.shots\b/);
    } finally { site.close(); }
  }
});

test('the published guides are reproducible and stale or missing translations stop publication', () => {
  const temp = mkdtempSync(join(tmpdir(), 'localized-guides-'));
  try {
    const run = spawnSync(process.execPath, ['scripts/release/readmes.ts', temp], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    for (const file of ['README.md', ...readdirSync('docs/i18n').map(name => 'docs/i18n/' + name)]) {
      assert.equal(readFileSync(file, 'utf8'), readFileSync(join(temp, file), 'utf8'), file);
    }
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('the guide builder rejects incomplete or malformed translation sources', () => {
  const temp = mkdtempSync(join(tmpdir(), 'bad-locale-'));
  try {
    mkdirSync(join(temp, 'site/i18n'), { recursive: true });
    for (const data of ['null', 'true', '{}', '{"name":" "}']) {
      writeFileSync(join(temp, 'site/i18n/en.json'), data);
      const run = spawnSync(process.execPath, [join(process.cwd(), 'scripts/release/readmes.ts'), temp],
        { cwd: temp, encoding: 'utf8' });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /Invalid installation catalog: en/);
    }
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('each generated guide links one line coverage badge under the logo to the report', () => {
  const temp = mkdtempSync(join(tmpdir(), 'coverage-guides-'));
  try {
    const run = spawnSync(process.execPath, ['scripts/release/readmes.ts', temp], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const url = 'https://wh1testr1pe.github.io/ratemify/coverage/';
    for (const path of ['README.md', ...readdirSync('docs/i18n').map(name => 'docs/i18n/' + name)]) {
      const text = readFileSync(join(temp, path), 'utf8');
      assert.ok(text.includes('</h1>\n\n[![Line coverage](' + url + 'badge.svg)](' + url + ')'), path);
      assert.equal(text.split('badge.svg').length, 2);
    }
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
