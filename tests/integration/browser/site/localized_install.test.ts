import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { translateSetting } from '../../../../src/presentation/lampa/settings/settings_translations';
import { readMessages, screenshots } from '../../../../scripts/release/catalog';
import { checksum } from '../../../../scripts/release/artifact';
import { createPageSession } from '../../../fixtures/browser/browser';

const browser = createPageSession();
after(browser.dispose);

const languages = ['en', 'ru', 'uk', 'be', 'zh', 'pt', 'bg', 'he', 'cs', 'ro', 'fr', 'pl', 'lt', 'es'] as const;

function publish(dir: string, preview = false) {
  const output = join(dir, preview ? 'preview' : 'stable');
  const bytes = Buffer.from('script');
  writeFileSync(join(dir, 'ratemify.js'), bytes);
  writeFileSync(join(dir, 'ratemify.js.sha256'), checksum(bytes));
  writeFileSync(join(dir, 'CHANGELOG.md'), '');
  execFileSync(process.execPath, ['scripts/release/site.ts', dir, output, ...(preview ? [] : ['v2.1.1', dir])]);
  return pathToFileURL(join(output, 'index.html')).href;
}

test('published site follows browser language, switches without resetting context and remembers the choice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'localized-pages-'));
  try {
    const url = publish(dir);
    const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 320, height: 720 } });
    await page.goto(url);
    const root = page.locator('html');
    assert.equal(await root.getAttribute('lang'), 'ru');
    const select = page.locator('select');
    assert.deepEqual(await select.locator('option').evaluateAll(items => items.map(e => e.getAttribute('value'))), languages);
    await page.locator('summary').click();
    await page.locator('#theme').click();
    const theme = await root.getAttribute('data-theme');
    const headings = new Set<string>();
    for (const language of languages) {
      await select.selectOption(language);
      assert.equal(await root.getAttribute('lang'), language);
      assert.equal(await root.getAttribute('dir'), language === 'he' ? 'rtl' : 'ltr');
      assert.equal(await root.getAttribute('data-theme'), theme);
      assert.ok(await page.locator('details[open] code').isVisible());
      assert.equal(await page.locator('.guide + details[data-channel="preview"]').count(), 1);
      assert.equal(await page.locator('img[src*="screenshots/"]').count(), 0);
      headings.add(await page.locator('.guide h2').innerText());
      for (const size of [100, 200]) {
        assert.ok(await page.evaluate(percent => {
          document.documentElement.style.fontSize = percent + '%';
          return document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('code')].every(e => e.scrollWidth <= e.clientWidth + 1);
        }, size), language + ' at ' + size);
      }
    }
    assert.equal(headings.size, languages.length);
    await page.goto(url);
    assert.equal(await select.inputValue(), 'es');
    await page.goto(url + '?lang=he');
    assert.equal(await select.inputValue(), 'he');
    assert.equal(await page.locator('code').first().textContent(), 'https://wh1testr1pe.github.io/ratemify/ratemify.js');
    assert.equal(await page.locator('code').first().evaluate(e => getComputedStyle(e).direction), 'ltr');
    const fallback = await browser.newPage({ locale: 'de-DE' });
    await fallback.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw Error('Blocked'); } }));
    await fallback.goto(publish(dir, true) + '?lang=constructor');
    assert.equal(await fallback.locator('html').getAttribute('lang'), 'en');
    await fallback.locator('select').selectOption('fr');
    assert.equal(await fallback.locator('html').getAttribute('lang'), 'fr');
    assert.equal(await fallback.locator('[data-channel="stable"]').count(), 0);
    await fallback.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    assert.ok(!(await fallback.locator('ol').innerText()).includes('Stable'));
    assert.ok((await fallback.locator('ol').innerText()).includes('Preview'));
    await fallback.locator('.copy').click();
    assert.match(await fallback.locator('[role=status]').innerText(), /manuellement/);
    assert.equal(await fallback.evaluate(() => getSelection()?.toString()), 'https://wh1testr1pe.github.io/ratemify/preview/ratemify.js');
  } finally {
    try { await browser.closePages(); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('every installation guide names Ratemify in the Stable update instructions', () => {
  for (const lang of languages) {
    const file = lang === 'en' ? 'README.md' : 'docs/i18n/README.' + lang + '.md';
    const guide = readFileSync(file, 'utf8');
    assert.doesNotMatch(guide, /lampa[\s_-]+poster[\s_-]+ratings/i, file);
    const { migration } = readMessages(lang);
    assert.ok(guide.includes(migration) && migration.includes('Ratemify') && migration.includes('Stable'), file);
  }
});

test('each README uses its own six screenshots in the same order and links to the other languages', () => {
  const scenes = ['catalog', 'grid', 'standard', 'cardify', 'feed', 'settings'] as const;
  const digests = new Set<string>();
  for (const lang of languages) {
    const file = lang === 'en' ? 'README.md' : 'docs/i18n/README.' + lang + '.md';
    const text = readFileSync(file, 'utf8');
    if (lang !== 'en') assert.ok(!text.includes('[Git hooks]'), file);
    if (lang === 'he') {
      assert.ok(text.includes('<div dir="rtl">'));
      assert.match(text, /<div dir="ltr">[^]*?catalog\.webp[^]*?settings\.webp[^]*?<\/div>/);
    }
    const messages = readMessages(lang);
    const paths = scenes.map(scene => (lang === 'en' ? '' : '../../') + 'assets/screenshots/' + lang + '/' + scene + '.webp');
    const images = text.match(/!\[[^\]]+\]\([^)]+\.webp\)/g);
    assert.deepEqual(images, scenes.map((scene, i) => '![' + messages[scene] + '](' + paths[i] + ')'), file);
    for (const path of paths) {
      const bytes = readFileSync(join(dirname(file), path));
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', path);
      const digest = checksum(bytes);
      assert.ok(!digests.has(digest), 'Repeated screenshot in ' + file + ': ' + path);
      digests.add(digest);
    }
    for (const other of languages.filter(code => code !== lang)) assert.ok(text.includes('[' + other.toUpperCase() + ']('), other);
    for (const prefix of ['', 'preview/']) assert.ok(text.includes('https://wh1testr1pe.github.io/ratemify/' + prefix + 'ratemify.js'));
  }
});

test('all guides keep Lampa compatibility visible, including on narrow screens', async () => {
  for (const lang of languages) {
    const file = lang === 'en' ? 'README.md' : 'docs/i18n/README.' + lang + '.md';
    assert.ok(readFileSync(file, 'utf8').includes('Lampa 3.x'), file);
  }
  const dir = mkdtempSync(join(tmpdir(), 'mobile-guides-'));
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
    await page.goto(publish(dir));
    assert.ok(await page.getByText('Lampa 3.x', { exact: false }).first().isVisible());
    assert.ok(await page.locator('nav').evaluate(el => el.clientHeight < 75), 'phone header should fit one row');
    for (const lang of languages) {
      await page.locator('select').selectOption(lang);
      assert.ok(await page.locator('.copy').first().evaluate(e => e.getBoundingClientRect().bottom <= innerHeight), lang);
    }
  } finally {
    try { await browser.closePages(); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('translated instructions use Lampa menu labels and match the actual settings on every device locale', () => {
  for (const lang of languages) {
    const m = readMessages(lang);
    assert.equal(m.imdb, translateSetting('Show IMDb', lang));
    assert.equal(m.kp, translateSetting('Show Kinopoisk', lang));
    assert.equal(m.update, translateSetting('Update ratings via CUB', lang));
    assert.equal(m.reset, translateSetting('Clear cached ratings', lang));
    for (const step of [m.open, m.paste, m.sources]) assert.match(step, /^[^*]*\*\*[^*]+\*\*[^*]*$/);
    assert.ok(m.open.includes(m.settings) && m.sources.includes(m.settings), lang);
    assert.ok(m.preview.includes('main') && m.paste.includes('Stable'), lang);
    assert.ok(m.copyPreview.includes('Preview') && m.copyStable.includes('Stable'), lang);
    assert.ok(m.intro.includes('IMDb') && m.intro.includes('TMDB'), lang);
    if (lang === 'be') assert.ok(m.open.includes('\u041f\u0430\u0448\u044b\u0440\u044d\u043d\u043d\u044f'));
    if (lang === 'pl') assert.equal(m.feed, 'Kanał');
    if (lang === 'cs') assert.equal(m.feed, 'Kanál');
  }
});

test('the language arrow is centered and inset from the frame in both directions and themes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'language-picker-'));
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
    await page.goto(publish(dir));
    const select = page.getByRole('combobox');
    for (const locale of ['ru', 'he']) {
      await select.selectOption(locale);
      for (const dark of [true, false]) {
        await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
        for (const scale of [100, 200]) {
          await page.evaluate(size => { document.documentElement.style.fontSize = size + '%'; }, scale);
          const png = (await select.screenshot()).toString('base64');
          const arrow = await page.evaluate(async options => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + options.png;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0);
            const pixels = context.getImageData(0, 0, image.width, image.height).data;
            const distances: number[] = [];
            const rows: number[] = [];
            for (let y = 2; y < image.height - 2; y++) {
              for (let d = 2; d < 28 * options.scale / 100; d++) {
                const x = options.rtl ? d : image.width - 1 - d;
                const ink = pixels[(y * image.width + x) * 4]!;
                if (options.dark ? ink > 156 : ink < 105) {
                  distances.push(d);
                  rows.push(y);
                }
              }
            }
            return { inset: Math.min(...distances), width: Math.max(...distances) - Math.min(...distances),
              center: (Math.min(...rows) + Math.max(...rows) + 1 - image.height) / 2 };
          }, { png, dark, rtl: locale === 'he', scale });
          const label = JSON.stringify({ locale, scale, dark, arrow });
          assert.ok(arrow.inset >= 8 * scale / 100 && arrow.inset <= 16 * scale / 100, label);
          assert.ok(arrow.width >= 6 * scale / 100 && Math.abs(arrow.center) <= 1.5, label);
        }
      }
    }
  } finally {
    try { await browser.closePages(); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('all localized screenshots decode at full HD resolution', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-'));
  try {
    const file = join(dir, 'index.html');
    writeFileSync(file, '<!doctype html><title>Gallery</title>');
    const page = await browser.newPage();
    await page.goto(pathToFileURL(file).href);
    for (const lang of languages) {
      const urls = screenshots.map(scene => pathToFileURL(join('assets/screenshots', lang, scene + '.webp')).href);
      const failures = await page.evaluate(async sources => {
        const invalid: string[] = [];
        for (const src of sources) {
          const image = new Image();
          image.src = src;
          try {
            await image.decode();
            if (image.naturalWidth !== 1920 || image.naturalHeight !== 1080) invalid.push(src);
          } catch { invalid.push(src); }
        }
        return invalid;
      }, urls);
      assert.deepEqual(failures, [], lang);
    }
  } finally {
    try { await browser.closePages(); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});
