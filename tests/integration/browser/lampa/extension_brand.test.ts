import { after, before, test } from 'node:test';
import type { Browser } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchBrowser, closeBrowser } from '../../../fixtures/browser/browser';

const stable = 'https://wh1testr1pe.github.io/ratemify/ratemify.js';
const preview = 'https://wh1testr1pe.github.io/ratemify/preview/ratemify.js';
const fixture = readFileSync(new URL('../../../fixtures/browser/detail_page.html', import.meta.url), 'utf8');
const bundle = fileURLToPath(new URL('../../../../ratemify.js', import.meta.url));
let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

test('the offline bundle renders the same monochrome R in settings and installed extensions', async () => {
  const page = await browser.newPage();
  try {
    page.setDefaultTimeout(4000);
    await page.setContent(fixture);
    await page.evaluate(url => {
      window.Lampa!.SettingsApi.addComponent = ({ icon }) => {
        document.querySelector('#menu')!.innerHTML = icon;
      };
      document.body.insertAdjacentHTML('beforeend', '<div id="menu"></div><div class="extensions__item">' +
        '<div class="extensions__item-name">My scores</div><div class="extensions__item-descr"></div>' +
        '<div class="extensions__item-code">200</div></div>');
      document.querySelector('.extensions__item-descr')!.textContent = url;
    }, stable);
    await page.addScriptTag({ path: bundle });
    const name = page.locator('.extensions__item-name');
    assert.equal(await name.locator('svg').count(), 1);
    assert.equal(await name.textContent(), 'My scores');
    const expected = readFileSync('assets/brand/mark.svg', 'utf8').match(/ d="([^"]+)"/)![1]!;
    for (const selector of ['#menu', '.extensions__item-name']) {
      const icon = page.locator(selector + ' svg');
      assert.equal(await icon.locator('path').getAttribute('d'), expected);
      assert.equal(await icon.getAttribute('aria-hidden'), 'true');
      for (const color of ['rgb(255, 255, 255)', 'rgb(0, 0, 0)']) {
        await page.locator(selector).evaluate((el, value) => { (el as HTMLElement).style.color = value; }, color);
        assert.equal(await icon.locator('path').evaluate(el => getComputedStyle(el).fill), color);
      }
    }
    await page.locator('.extensions__item-descr').evaluate((el, url) => { el.textContent = url; }, stable + '.other');
    assert.equal(await name.locator('svg').count(), 0);
    assert.equal(await name.textContent(), 'My scores');
    assert.equal(await page.locator('.extensions__item-code').textContent(), '200');
  } finally { await page.close(); }
});

test('lazy, renamed and recycled entries get one icon only for the two exact installation URLs', async () => {
  const page = await browser.newPage();
  try {
    page.setDefaultTimeout(4000);
    await page.setContent(fixture);
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<div class="extensions__item">' +
        '<div class="extensions__item-name">Ratemify</div><div class="extensions__item-descr"></div></div>' +
        '<div class="extensions__item-name">Other</div><div class="extensions__item-descr"></div>');
    });
    const outside = page.locator('body > .extensions__item-descr');
    await outside.evaluate((el, url) => { el.textContent = url; }, stable);
    assert.equal(await page.locator('body > .extensions__item-name svg').count(), 0);
    const row = page.locator('.extensions__item');
    const label = row.locator('.extensions__item-name');
    const icon = label.locator('svg');
    const update = (url: string) => row.locator('.extensions__item-descr').evaluate((el, value) => { el.textContent = value; }, url);
    await update(stable + '?other');
    assert.equal(await icon.count(), 0);
    await update(preview);
    assert.equal(await icon.count(), 1);
    await label.evaluate(el => { el.textContent = 'Ratemify Preview'; });
    await update(preview);
    assert.equal(await icon.count(), 1);
    assert.equal(await label.textContent(), 'Ratemify Preview');
    assert.ok((await icon.boundingBox())!.width > 0);
    await update('https://example.org/ratemify.js');
    assert.equal(await icon.count(), 0);
    await page.evaluate(url => {
      document.body.innerHTML = '<div class="extensions__item"><div class="extensions__item-descr">' + url + '</div></div>';
    }, stable);
    await row.evaluate(el => el.insertAdjacentHTML('afterbegin', '<div class="extensions__item-name">Test</div>'));
    assert.equal(await icon.count(), 1);
    await row.locator('.extensions__item-descr').evaluate(el => el.remove());
    assert.equal(await icon.count(), 0);
    await row.evaluate((el, url) => {
      el.insertAdjacentHTML('beforeend', '<div class="extensions__item-descr">' + url + '</div>');
    }, stable);
    assert.equal(await icon.count(), 1);
  } finally { await page.close(); }
});
