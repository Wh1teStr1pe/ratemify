import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from '@playwright/test';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';

const fixture = readFileSync(new URL('../../../fixtures/browser/detail_page.html', import.meta.url), 'utf8');
const bundle = fileURLToPath(new URL('../../../../ratemify.js', import.meta.url));
let browser: Browser;

before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

test('a reattached detail header uses current preferences without another full event', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.addScriptTag({ path: bundle });
    const header = await page.locator('.full-start-new').elementHandle();
    await header.evaluate(element => {
      const row = document.querySelector<HTMLTemplateElement>('#row')!;
      element.querySelector('.full-start-new__right')!.append(row.content.cloneNode(true));
      document.dispatchEvent(new CustomEvent('full', {
        detail: { type: 'complite', body: element, data: { movie: { id: 42, imdb_rating: 8.5 } } },
      }));
    });
    const badge = page.locator('.lpr-detail-score');
    await badge.waitFor({ timeout: 1500 });
    await header.evaluate(element => element.remove());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    await header.evaluate(element => {
      const host = (window as Window & { Lampa?: { Storage: { field(key: string): boolean } } }).Lampa;
      if (!host) throw new Error('Missing Lampa fixture');
      host.Storage.field = () => false;
      document.querySelector('.activity')!.append(element);
      document.dispatchEvent(new CustomEvent('activity', { detail: { type: 'start' } }));
    });
    await badge.waitFor({ state: 'detached', timeout: 1500 });
  } finally { await page.close(); }
});

test('a blocked database open cannot hold up the three visible posters', async () => {
  const page = await browser.newPage();
  try {
    await page.route('https://lampa.test/**', route => route.fulfill({ contentType: 'text/html', body: fixture }));
    await page.goto('https://lampa.test/');
    const blocker = await page.evaluateHandle(async () => {
      const open = indexedDB.open('lampa-poster-ratings', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('ratings');
      await new Promise<void>((resolve, reject) => {
        open.onsuccess = () => resolve();
        open.onerror = () => reject(open.error);
      });
      const deletion = indexedDB.deleteDatabase('lampa-poster-ratings');
      await new Promise<void>((resolve, reject) => {
        deletion.onblocked = () => resolve();
        deletion.onerror = () => reject(deletion.error);
      });
      return open.result;
    });
    await installLookupFixture(page);
    await page.addScriptTag({ path: bundle });
    await page.waitForFunction(() => document.querySelectorAll('.lampa-poster-ratings').length === 3, null, { timeout: 2500 });
    await blocker.evaluate(db => db.close());
    await page.locator('.card').first().evaluate(element => {
      Object.assign(element, { card_data: { id: 4, media_type: 'movie' } });
      element.dispatchEvent(new Event('update'));
    });
    await page.getByText('IMDb 8.4', { exact: true }).waitFor({ timeout: 2000 });
  } finally { await page.close(); }
});

async function installLookupFixture(page: Page, stallFirstTwo = false) {
  await page.evaluate(stall => {
    const host = (window as Window & { Lampa?: object }).Lampa;
    if (!host) throw new Error('Missing Lampa fixture');
    Object.assign(host, {
      Storage: { field: () => true },
      Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
      Reguest: class {
        native(url: string, reply: (raw: unknown) => void) {
          const id = Number(new URL(url).pathname.split('/').pop());
          document.dispatchEvent(new CustomEvent('fixture-request', { detail: id }));
          if (!stall || id > 2) reply({ id, imdb_rating: 8 + id / 10 });
        }
        clear() { throw new Error('Host cleanup failed'); }
      },
    });
    for (const id of [1, 2, 3]) {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id, media_type: 'movie' } });
      card.innerHTML = '<div class="card__view" style="height:50px"></div>';
      document.querySelector('.activity')!.append(card);
    }
  }, stallFirstTwo);
}

test('a CUB timeout with failing cleanup releases the queue without page errors', async () => {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setContent(fixture);
    await page.clock.install();
    await installLookupFixture(page, true);
    await page.addScriptTag({ path: bundle });
    await page.waitForTimeout(100);
    await page.clock.runFor(7000);
    await page.getByText('IMDb 8.3', { exact: true }).waitFor({ timeout: 1500 });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('a locked ratings store cannot stall enrichment or replace fresh scores after release', async () => {
  const page = await browser.newPage();
  try {
    await page.route('https://lampa.test/**', route => route.fulfill({ contentType: 'text/html', body: fixture }));
    await page.goto('https://lampa.test/');
    const unlock = await page.evaluateHandle(async () => {
      const open = indexedDB.open('lampa-poster-ratings', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('ratings');
      await new Promise<void>((resolve, reject) => {
        open.onsuccess = () => resolve();
        open.onerror = () => reject(open.error);
      });
      const db = open.result;
      const tx = db.transaction('ratings', 'readwrite');
      const store = tx.objectStore('ratings');
      store.put({ imdb: '2.0', kp: null, expires: 0 }, 'movie:1');
      let locked = true;
      function hold() { if (locked) store.get('movie:1').onsuccess = hold; }
      hold();
      return () => { locked = false; db.close(); };
    });
    await installLookupFixture(page);
    await page.addScriptTag({ path: bundle });
    await page.waitForFunction(() => document.querySelectorAll('.lampa-poster-ratings').length === 3, null, { timeout: 3000 });
    await unlock.evaluate(release => release());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await page.locator('.lampa-poster-ratings').allTextContents(), ['IMDb 8.1', 'IMDb 8.2', 'IMDb 8.3']);
  } finally { await page.close(); }
});

test('the visibility delay follows a rebound card and skips an inactive screen', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await installLookupFixture(page);
    const requests = await page.evaluateHandle(() => {
      const ids: number[] = [];
      document.addEventListener('fixture-request', event => ids.push((event as CustomEvent<number>).detail));
      const cards = document.querySelectorAll('.card');
      for (const [i, card] of cards.entries()) {
        Object.assign(card, { card_data: { id: i + 1, media_type: 'movie', kp_rating: 6 } });
      }
      const background = document.createElement('div');
      background.className = 'activity activity--active';
      background.id = 'leaving';
      document.body.append(background);
      background.append(cards[1]!);
      return ids;
    });
    await page.addScriptTag({ path: bundle });
    await page.waitForFunction(() => document.querySelectorAll('.lampa-poster-ratings').length === 3);
    await page.evaluate(() => {
      Object.assign(document.querySelector('.card')!, { card_data: { id: 4, media_type: 'movie', kp_rating: 6 } });
      document.querySelector('#leaving')!.classList.remove('activity--active');
    });
    await page.getByText('IMDb 8.4 · KP 6.0', { exact: true }).waitFor({ timeout: 2000 });
    assert.deepEqual(await requests.evaluate(ids => ids.slice().sort((a, b) => a - b)), [3, 4]);
  } finally { await page.close(); }
});

test('a recycled collection restores the native badge and can become a rated poster again', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await installLookupFixture(page);
    const card = page.locator('.card').first();
    await card.evaluate(element => {
      Object.assign(element, { card_data: { id: 1, kp_rating: 7 } });
      element.firstElementChild!.innerHTML = '<span class="card__vote">90</span>';
    });
    await page.addScriptTag({ path: bundle });
    await card.locator('.lampa-poster-ratings').waitFor();
    await card.evaluate(element => {
      element.classList.add('card--collection');
      Object.assign(element, { card_data: { id: 5, kp_rating: 4 } });
      element.dispatchEvent(new Event('update'));
    });
    await card.locator('.card__vote').waitFor({ timeout: 1500 });
    assert.equal(await card.locator('.lampa-poster-ratings').count(), 0);
    await card.evaluate(element => {
      element.classList.remove('card--collection');
      Object.assign(element, { card_data: { id: 6, kp_rating: 9 } });
      element.dispatchEvent(new Event('update'));
    });
    await card.getByText('KP 9.0', { exact: true }).waitFor({ timeout: 1500 });
  } finally { await page.close(); }
});

test('a poster redraw reads scores learned from another row for the same title', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await installLookupFixture(page);
    await page.evaluate(() => {
      const host = (window as Window & { Lampa?: { Storage: { field(key: string): boolean } } }).Lampa!;
      host.Storage.field = key => !key.endsWith('_enrich');
      for (const card of document.querySelectorAll('.card')) Object.assign(card, { card_data: { id: 1, kp_rating: 7 } });
    });
    await page.addScriptTag({ path: bundle });
    const cards = page.locator('.card');
    await cards.first().getByText('KP 7.0').waitFor();
    await cards.nth(1).evaluate(element => {
      Object.assign(element, { card_data: { id: 1, imdb_rating: 9 } });
      element.dispatchEvent(new Event('update'));
    });
    await cards.nth(1).getByText('IMDb 9.0').waitFor();
    await cards.first().evaluate(element => element.dispatchEvent(new Event('update')));
    await cards.first().getByText('IMDb 9.0').waitFor({ timeout: 1500 });
  } finally { await page.close(); }
});

test('a new visibility event revalidates an expired poster that kept its DOM binding', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.clock.install();
    await installLookupFixture(page);
    const requests = await page.evaluateHandle(() => {
      const ids: number[] = [];
      document.addEventListener('fixture-request', event => ids.push((event as CustomEvent<number>).detail));
      return ids;
    });
    await page.addScriptTag({ path: bundle });
    const card = page.locator('.card').first();
    await card.getByText('IMDb 8.1').waitFor();
    await page.clock.fastForward('24:00:01');
    await card.evaluate(element => element.dispatchEvent(new Event('visible')));
    await page.clock.runFor(400);
    assert.equal(await requests.evaluate(ids => ids.filter(id => id === 1).length), 2);
  } finally { await page.close(); }
});

test('a poster detached and reinserted as a collection restores its native vote', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await installLookupFixture(page);
    const card = await page.locator('.card').first().elementHandle();
    await card.evaluate(element => {
      Object.assign(element, { card_data: { id: 1, kp_rating: 7 } });
      element.firstElementChild!.innerHTML = '<span class="card__vote">90</span>';
    });
    await page.addScriptTag({ path: bundle });
    await page.getByText('KP 7.0', { exact: true }).waitFor();
    await card.evaluate(element => element.remove());
    await card.evaluate(element => {
      element.classList.add('card--collection');
      Object.assign(element, { card_data: { id: 2 } });
      document.querySelector('.activity')!.append(element);
    });
    const collection = page.locator('.card--collection');
    // A count can already be visible before IntersectionObserver rebinds the recycled card.
    await collection.locator('.lampa-poster-ratings').waitFor({ state: 'detached', timeout: 1500 });
    await collection.locator('.card__vote').waitFor({ timeout: 1500 });
    assert.equal(await collection.locator('.lampa-poster-ratings').count(), 0);
  } finally { await page.close(); }
});

test('a visible disk-only poster survives memory eviction with CUB disabled', async () => {
  const page = await browser.newPage();
  try {
    await page.route('https://lampa.test/**', route => route.fulfill({ contentType: 'text/html', body: fixture }));
    await page.goto('https://lampa.test/');
    await page.evaluate(async () => {
      const open = indexedDB.open('lampa-poster-ratings', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('ratings').createIndex('expires', 'expires');
      await new Promise<void>((resolve, reject) => {
        open.onsuccess = () => resolve();
        open.onerror = () => reject(open.error);
      });
      const tx = open.result.transaction('ratings', 'readwrite');
      const store = tx.objectStore('ratings');
      for (let id = 1; id <= 1001; id++) store.put({ imdb: '8.0', kp: null, expires: Date.now() + 86400000 }, 'movie:' + id);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      open.result.close();
    });
    const addPosters = ({ first, last }: { first: number; last: number }) => {
      const fragment = document.createDocumentFragment();
      for (let id = first; id <= last; id++) {
        const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id } });
        card.style.cssText = 'position:fixed;top:0;left:0;width:100px;height:40px';
        card.innerHTML = '<div class="card__view"></div>';
        fragment.append(card);
      }
      document.querySelector('.activity')!.append(fragment);
    };
    await page.evaluate(addPosters, { first: 1, last: 1 });
    await page.addScriptTag({ path: bundle });
    const badge = page.locator('.card').first().locator('.lampa-poster-ratings');
    await badge.waitFor();
    await page.evaluate(addPosters, { first: 2, last: 1001 });
    await page.waitForFunction(() => document.querySelectorAll('.lampa-poster-ratings').length === 1001);
    await page.locator('.card').first().evaluate(element => element.dispatchEvent(new Event('update')));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    await badge.waitFor({ timeout: 1500 });
    assert.equal(await badge.textContent(), 'IMDb 8.0');
  } finally { await page.close(); }
});

test('cards inside an added row are observed', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      Object.assign((window as Window & { Lampa?: object }).Lampa!, {
        Storage: { field: () => true }, Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
        Reguest: class { native(_url: string, reply: (raw: unknown) => void) { reply({ id: 1, imdb_rating: 8.1 }); } clear() {} },
      });
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      const row = document.createElement('div');
      row.className = 'items-line';
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id: 1, media_type: 'movie' } });
      card.innerHTML = '<div class="card__view" style="height:50px"></div>';
      row.append(card);
      document.querySelector('.activity')!.append(row);
    });
    await page.getByText('IMDb 8.1', { exact: true }).waitFor({ timeout: 3000 });
  } finally { await page.close(); }
});
