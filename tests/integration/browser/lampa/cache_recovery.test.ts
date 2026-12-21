import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Browser } from '@playwright/test';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';

const fixture = readFileSync(new URL('../../../fixtures/browser/detail_page.html', import.meta.url), 'utf8');
const bundle = fileURLToPath(new URL('../../../../ratemify.js', import.meta.url));
let browser: Browser;

before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

for (const action of ['reopen', 'update']) test(`poster ${action} after an aborted IndexedDB read restores KP and persists IMDb`, async () => {
  const page = await browser.newPage();
  try {
    await page.route('https://lampa.test/**', route => route.fulfill({ contentType: 'text/html', body: fixture }));
    await page.goto('https://lampa.test/');
    await page.evaluate(async () => {
      const open = indexedDB.open('lampa-poster-ratings', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('ratings').createIndex('expires', 'expires');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const tx = db.transaction('ratings', 'readwrite');
      tx.objectStore('ratings').put({ imdb: '8.2', kp: '7.4', expires: Date.now() + 86400000 }, 'movie:1');
      await new Promise<void>(resolve => { tx.oncomplete = () => resolve(); });
      db.close();
      const original = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'get')!.value as IDBObjectStore['get'];
      IDBObjectStore.prototype.get = function (key) {
        IDBObjectStore.prototype.get = original;
        const request = original.call(this, key);
        this.transaction.addEventListener('abort', () => { document.documentElement.dataset.readFailed = 'yes'; });
        this.transaction.abort();
        return request;
      };
      const put = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'put')!.value as IDBObjectStore['put'];
      IDBObjectStore.prototype.put = function (value, key) {
        const request = put.call(this, value, key);
        if (key === 'movie:1') this.transaction.addEventListener('complete', () => {
          document.documentElement.dataset.persisted = 'yes';
        });
        return request;
      };
    });
    const mount = async (imdb: number | null) => page.evaluate(imdb => {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id: 1, imdb_rating: imdb } });
      card.innerHTML = '<div class="card__view" style="height:100px"></div>';
      document.querySelector('.activity')!.replaceChildren(card);
    }, imdb);
    await page.addScriptTag({ path: bundle });
    await mount(8.9);
    const badge = page.locator('.lampa-poster-ratings');
    await badge.waitFor({ timeout: 1500 });
    await page.waitForFunction(() => document.documentElement.dataset.readFailed === 'yes', null, { timeout: 1500 });
    if (action === 'reopen') await mount(8.9);
    else await page.locator('.card').dispatchEvent('update');
    await page.getByText('KP 7.4', { exact: true }).waitFor({ timeout: 1500 });
    assert.equal(await badge.textContent(), 'IMDb 8.9 · KP 7.4');
    await page.waitForFunction(() => document.documentElement.dataset.persisted === 'yes', null, { timeout: 1500 });
    await page.reload();
    await page.addScriptTag({ path: bundle });
    await mount(null);
    await badge.waitFor({ timeout: 1500 });
    assert.equal(await badge.textContent(), 'IMDb 8.9 · KP 7.4');
  } finally { await page.close(); }
});

test('two visible posters converge when a second row brings the missing score without a host redraw', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.addScriptTag({ path: bundle });
    const add = (imdb: number | null, kp: number | null) => page.evaluate(data => {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: data });
      card.innerHTML = '<div class="card__view" style="height:100px"></div>';
      document.querySelector('.activity')!.append(card);
    }, { id: 42, imdb_rating: imdb, kp_rating: kp });
    await add(8.3, null);
    const badges = page.locator('.lampa-poster-ratings');
    await badges.first().waitFor({ timeout: 1500 });
    await add(null, 7.6);
    await badges.nth(1).filter({ hasText: 'IMDb 8.3' }).waitFor({ timeout: 1500 });
    assert.deepEqual(await badges.allTextContents(), ['IMDb 8.3 · KP 7.6', 'IMDb 8.3 · KP 7.6']);
  } finally { await page.close(); }
});
