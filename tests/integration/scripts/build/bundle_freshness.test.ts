import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));

// The browser tests load the committed bundle, so it must be built from the current sources.
test('the committed bundle matches a fresh build of the sources', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ratemify-bundle-'));
  try {
    const output = join(directory, 'ratemify.js');
    // The build script of package.json, with its output redirected, so the two cannot drift apart.
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: { build: string } };
    const [runner, ...args] = pkg.scripts.build.split(' ');
    assert.equal(runner, 'bun');
    const outfile = args.indexOf('--outfile');
    assert.ok(outfile > 0, 'the build script names its --outfile');
    args[outfile + 1] = output;
    const build = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    assert.ok(readFileSync(output, 'utf8') === readFileSync(join(root, 'ratemify.js'), 'utf8'),
      'ratemify.js is stale: run bun run build');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('the standalone script includes the runtime dependency notices', () => {
  const script = readFileSync(join(root, 'ratemify.js'), 'utf8');
  for (const author of ['Matthew Phillips', 'John Hurliman', 'Tanner Linsley', 'Preact Team', 'Sindre Sorhus', 'Toru Nagashima']) {
    assert.ok(script.includes(author), 'missing attribution for ' + author);
  }
  assert.match(script, /Redistribution and use in source and binary forms/);
  assert.match(script, /Permission is hereby granted/);
});

test('the installed script carries the project MIT license before the dependency notices', () => {
  const script = readFileSync(join(root, 'ratemify.js'), 'utf8');
  assert.ok(script.startsWith('/*!\nMIT License\n\nCopyright (c) 2026 Ivan Zorin\n'), 'missing project license');
  const license = readFileSync(join(root, 'LICENSE'), 'utf8');
  const notices = readFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  assert.ok(script.startsWith('/*!\n' + license + '\n' + notices + '*/'));
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { license?: string };
  assert.equal(manifest.license, 'MIT');
});

test('Lampa recognizes the minified script as a working extension', () => {
  // Lampa 3.5.3 checks the downloaded text independently of successful execution.
  const script = readFileSync(join(root, 'ratemify.js'), 'utf8');
  assert.ok(script.includes('// Ratemify uses Lampa.Listener and Lampa.SettingsApi.'));
  const status = /Lampa\./.test(script) ? 200 : 500;
  assert.equal(status, 200, 'Extensions reports the installed plugin as unconfirmed');
});

test('the README directs existing and new users to Ratemify without pinning a specific release', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes('src="assets/brand/wordmark.svg"'));
  assert.ok(readme.includes('alt="Ratemify for Lampa"'));
  const wordmark = readFileSync(join(root, 'assets/brand/wordmark.svg'), 'utf8');
  const mark = readFileSync(join(root, 'assets/brand/mark.svg'), 'utf8');
  assert.equal(wordmark.match(/<path[^>]+>/)?.[0], mark.match(/<path[^>]+>/)?.[0]);
  assert.match(wordmark, /prefers-color-scheme:\s*dark/);
  assert.doesNotMatch(mark + wordmark, /<(?:script|image|text)\b|\bhref=|\bon\w+=/i);
  assert.ok(readme.includes('Settings → Ratemify'));
  assert.ok(readme.includes('https://github.com/Wh1teStr1pe/ratemify/releases/latest'));
  assert.doesNotMatch(readme, /@v\d+\.|\/tag\/v\d+\.|\/lampa-poster-ratings\//);
  const links = Array.from(readme.matchAll(/^```text\n(https:\/\/[^\n]+)\n```/gm), match => match[1]);
  assert.deepEqual(links, [
    'https://wh1testr1pe.github.io/ratemify/ratemify.js',
    'https://wh1testr1pe.github.io/ratemify/preview/ratemify.js',
  ]);
});

test('fixed-color brand exports keep the original paths and work without theme support', () => {
  const read = (file: string) => readFileSync(join(root, 'assets/brand', file + '.svg'), 'utf8');
  const geometry = (svg: string) => ({
    viewBox: svg.match(/viewBox="[^"]+"/)?.[0],
    paths: svg.match(/<path[^>]+>/g),
  });
  for (const asset of ['mark', 'wordmark']) {
    const source = geometry(read(asset));
    for (const [variant, fill] of [['black', '#000'], ['white', '#fff']] as const) {
      const file = read(asset + '-' + variant);
      assert.deepEqual(geometry(file), source);
      assert.ok(file.includes('fill="' + fill + '"'));
      assert.doesNotMatch(file, /<style|currentColor|<script|<image|<text|\bhref=|\bon\w+=/i);
    }
  }
});
