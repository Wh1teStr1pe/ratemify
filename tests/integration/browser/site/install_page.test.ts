import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createPageSession } from '../../../fixtures/browser/browser';

const browser = createPageSession();
after(browser.dispose);

const template = readFileSync('site/index.html', 'utf8');
const pageUrl = pathToFileURL('site/index.html').href;

test('the stable action fits a small phone and both installation URLs reflow at large text sizes', async () => {
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
    await page.goto(pageUrl);
    assert.equal(await page.title(), 'Ratemify for Lampa · Install');
    assert.equal(await page.locator('h1 img.brand').count(), 1);
    assert.equal(await page.locator('h1 img.brand').getAttribute('alt'), 'Ratemify');
    assert.ok((await page.locator('ol').innerText()).includes('Settings → Ratemify'));
    assert.equal(await page.locator('nav a').getAttribute('href'), 'https://github.com/Wh1teStr1pe/ratemify');
    const button = page.locator('[data-channel="stable"] button');
    assert.ok(await button.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight),
      'copying the stable URL should not require scrolling on a small phone');
    await page.locator('summary').click();
    for (const width of [320, 390, 568, 768, 1024, 1440, 2560]) {
      await page.setViewportSize({ width, height: 800 });
      for (const size of [100, 200]) {
        const layout = await page.evaluate(percent => {
          document.documentElement.style.fontSize = percent + '%';
          const controls = [...document.querySelectorAll('button, summary')];
          const urls = [...document.querySelectorAll('input, code')];
          return {
            fits: document.documentElement.scrollWidth <= innerWidth,
            readable: urls.filter(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1).length,
            touch: controls.every(el => el.getBoundingClientRect().height >= 44),
          };
        }, size);
        assert.deepEqual(layout, { fits: true, readable: 2, touch: true }, width + 'px at ' + size + '%');
      }
    }
  } finally { await browser.closePages(); }
});

test('each channel copies its exact URL and keeps manual copying available if permission is denied', async () => {
  try {
    const page = await browser.newPage();
    await page.setContent(template.replace(/\{\{version\}\}/g, 'v1.0.0'));
    await page.locator('summary').click();
    for (const name of ['stable', 'preview']) {
      const expected = 'https://wh1testr1pe.github.io/ratemify/' +
        (name === 'preview' ? 'preview/' : '') + 'ratemify.js';
      const channel = page.locator('[data-channel="' + name + '"]');
      const button = channel.locator('button');
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async (value: string) => { document.title = value; },
        } });
      });
      await button.scrollIntoViewIfNeeded();
      const before = await button.boundingBox();
      await button.click();
      assert.equal(await page.title(), expected);
      assert.deepEqual(await button.boundingBox(), before);
      assert.match(await channel.getByRole('status').innerText({ timeout: 1000 }), /copied/i);
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('Denied')) } });
      });
      await button.click();
      assert.equal(await page.evaluate(() => getSelection()?.toString()), expected);
      assert.match(await channel.getByRole('status').innerText(), /manually/i);
    }
  } finally { await browser.closePages(); }
});

test('a late clipboard error cannot steal the selection from a newer channel', async () => {
  try {
    const page = await browser.newPage();
    await page.setContent(template);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: (url: string) => url.includes('/preview/') ? Promise.resolve() :
          new Promise((_, reject) => document.addEventListener('deny', () => reject(new Error('Denied')), { once: true })),
      } });
    });
    await page.locator('[data-channel="stable"] button').click();
    await page.locator('summary').click();
    await page.locator('[data-channel="preview"] button').click();
    await page.evaluate(() => document.dispatchEvent(new Event('deny')));
    assert.equal(await page.evaluate(() => getSelection()?.toString()), '');
    assert.equal(await page.locator('[data-channel="stable"] [role=status]').textContent(), '');
  } finally { await browser.closePages(); }
});

test('Stable keeps a compact copy action beside the full URL on phones and desktops', async () => {
  try {
    const page = await browser.newPage();
    await page.goto(pageUrl);
    const stable = page.locator('[data-channel="stable"]');
    for (const width of [320, 390, 832, 1366]) {
      await page.setViewportSize({ width, height: 800 });
      const url = await stable.locator('code').boundingBox();
      const copy = await stable.getByRole('button', { name: /copy stable url/i }).boundingBox();
      assert.ok(url && copy);
      assert.ok(copy.x >= url.x + url.width, 'the copy button should sit beside the URL at ' + width);
      assert.ok(copy.width >= 44 && copy.height >= 44);
      assert.ok(Math.abs(copy.y + copy.height / 2 - url.y - url.height / 2) < 1);
    }
  } finally { await browser.closePages(); }
});

test('on desktop Stable spans both columns between the posters and the installation steps', async () => {
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    await page.goto(pageUrl);
    const stable = await page.locator('[data-channel="stable"]').boundingBox();
    const art = await page.locator('.art').boundingBox();
    const guide = await page.locator('ol').boundingBox();
    assert.ok(stable && art && guide);
    assert.ok(stable.y >= art.y + art.height, 'Stable should be below the posters');
    assert.equal(stable.width, guide.width);
    assert.ok(stable.y + stable.height <= guide.y);
  } finally { await browser.closePages(); }
});

test('copy feedback keeps the Stable button under the pointer with enlarged text', async () => {
  try {
    const page = await browser.newPage();
    const copy = page.getByRole('button', { name: /copy stable url/i });
    for (const width of [320, 390, 832]) {
      await page.setContent(template.replace(/\{\{version\}\}/g, 'v1.0.0'));
      await page.setViewportSize({ width, height: 1600 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
      });
      const before = await copy.boundingBox();
      await copy.click();
      assert.deepEqual(await copy.boundingBox(), before, 'copy confirmation at ' + width);
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined }); });
      await copy.click();
      assert.deepEqual(await copy.boundingBox(), before, 'manual copy at ' + width);
      await page.reload();
    }
  } finally { await browser.closePages(); }
});

test('the page follows the system theme and switches without losing the installation context', async () => {
  try {
    for (const theme of ['light', 'dark'] as const) {
      const page = await browser.newPage({ colorScheme: theme });
      await page.goto(pageUrl);
      assert.equal(await page.locator('link[rel="icon"]').count(), 1);
      const mode = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
      assert.equal(await mode(), theme);
      const button = page.getByRole('button', { name: /theme/i });
      await page.locator('summary').click();
      await button.click();
      assert.equal(await mode(), theme === 'dark' ? 'light' : 'dark');
      assert.ok(await page.locator('details[open] code').isVisible());
      await button.press('Enter');
      assert.equal(await mode(), theme);
      await page.close();
    }
  } finally { await browser.closePages(); }
});

test('three equally aligned posters load with a legible rating row on each cover', async () => {
  try {
    const page = await browser.newPage();
    await page.goto(pageUrl);
    assert.equal(await page.locator('.art img').count(), 3);
    assert.equal(await page.locator('footer img').count(), 1);
    assert.ok(await page.evaluate(() => [...document.images].every(img => img.complete && img.naturalWidth > 0)));
    for (const width of [320, 390, 870, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      const rows = await page.locator('.poster .score').evaluateAll(scores => scores.map(score => {
        const box = score.getBoundingClientRect();
        const art = score.parentElement!.getBoundingClientRect();
        return { y: box.y, fits: box.left >= art.left && box.right <= art.right && score.clientWidth >= score.scrollWidth,
          text: score.textContent };
      }));
      assert.equal(rows.length, 3);
      for (const row of rows) {
        assert.match(row.text!, /^IMDb .* · KP .* · TMDB /);
        assert.equal(row.y, rows[0]!.y);
        assert.ok(row.fits, String(width));
      }
    }
  } finally { await browser.closePages(); }
});
