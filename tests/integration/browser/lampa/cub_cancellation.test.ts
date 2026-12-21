import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Browser } from '@playwright/test';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';
import { cards, setup } from '../../../fixtures/browser/cub_browser';

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

test('disabling CUB aborts outstanding direct work without replaying it on the host', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await cards(page, [1, 2, 3]);
    await page.evaluate(() => document.dispatchEvent(new Event('disable')));
    await page.clock.runFor(7000);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2', 'abort 1', 'abort 2']);
  } finally { await page.close(); }
});

test('reset interrupts active direct lookups before their deadline and discards queued titles', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await cards(page, [1, 2, 3]);
    await page.evaluate(() => {
      document.dispatchEvent(new Event('clear-cache'));
      document.querySelector('.activity')!.replaceChildren();
    });
    await page.clock.runFor(500);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2', 'abort 1', 'abort 2']);
  } finally { await page.close(); }
});

test('the native transport holds both slots until completion or timeout even after navigation', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stalledHost');
    await cards(page, [1, 2]);
    await cards(page, [3, 4]);
    assert.deepEqual(await calls(), ['host 1', 'host 2']);
    await page.clock.runFor(6100);
    assert.deepEqual(await calls(), ['host 1', 'host 2', 'host 3', 'host 4']);
  } finally { await page.close(); }
});

test('a shared direct request survives one disposal and expires with the last listener', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await cards(page, [1, 1]);
    await page.locator('.card').first().evaluate(el => el.remove());
    await page.clock.runFor(500);
    assert.deepEqual(await calls(), ['direct 1']);
    await cards(page, []);
    assert.deepEqual(await calls(), ['direct 1', 'abort 1']);
  } finally { await page.close(); }
});

test('a hung fetch times out once, releases the queue and ignores late replies', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await cards(page, [1, 2, 3]);
    await page.clock.runFor(6200);
    await page.evaluate(() => document.dispatchEvent(new Event('late')));
    await cards(page, [1, 2]);
    assert.deepEqual((await calls()).sort(), ['abort 1', 'abort 2', 'direct 1', 'direct 2', 'direct 3']);
    assert.equal(await page.locator('.lampa-poster-ratings').count(), 0);
  } finally { await page.close(); }
});

test('changing only TMDB on the sole poster joins its pending lookup without another fetch', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await cards(page, [1]);
    await page.locator('.card').evaluate(card => {
      Object.assign(card, { card_data: { id: 1, vote_average: 7.7 } });
      card.dispatchEvent(new Event('update'));
    });
    await page.clock.runFor(450);
    await page.evaluate(() => document.dispatchEvent(new Event('late')));
    assert.deepEqual(await calls(), ['direct 1']);
    assert.deepEqual(await page.locator('.lampa-poster-ratings').allTextContents(), ['IMDb 8.0 · TMDB 7.7']);
  } finally { await page.close(); }
});

test('changing rows keeps shared work for unmounted titles and releases only removed titles', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    const toggle = (ids: number[]) => page.evaluate(ids => {
      const row = Object.assign(document.createElement('div'), { className: 'items-line' });
      document.querySelector('.activity')!.replaceChildren(row);
      document.dispatchEvent(new CustomEvent('line', { detail: {
        type: 'toggle', line: { html: row }, data: { results: ids.map(id => ({ id })) },
      } }));
    }, ids);
    await toggle([1, 2, 3]);
    await page.clock.runFor(100);
    await toggle([2, 1, 4]);
    await page.clock.runFor(100);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2']);
    await toggle([1, 4]);
    await page.clock.runFor(100);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2', 'abort 2', 'direct 4']);
  } finally { await page.close(); }
});

test('changing only a local vote cannot roll back an IMDb score from a different row', async () => {
  const page = await browser.newPage();
  try {
    await setup(page, 'normal');
    await page.evaluate(() => {
      const row = document.querySelector('.activity')!;
      for (const [index, imdb] of [7, 8].entries()) {
        const card = Object.assign(document.createElement('div'), { className: 'card', card_data: {
          id: 1, imdb_rating: imdb, kp_rating: 6, vote_average: 5 + index,
        } });
        card.innerHTML = '<div class="card__view" style="height:40px"></div>';
        row.append(card);
      }
    });
    await page.waitForTimeout(100);
    const badges = page.locator('.lampa-poster-ratings');
    assert.deepEqual(await badges.allTextContents(), ['IMDb 8.0 · KP 6.0 · TMDB 5.0', 'IMDb 8.0 · KP 6.0 · TMDB 6.0']);
    await page.locator('.card').first().evaluate(card => {
      Object.assign(card, { card_data: { id: 1, imdb_rating: 7, kp_rating: 6, vote_average: 5.5 } });
      card.dispatchEvent(new Event('update'));
    });
    await page.clock.runFor(400);
    assert.deepEqual(await badges.allTextContents(), ['IMDb 8.0 · KP 6.0 · TMDB 5.5', 'IMDb 8.0 · KP 6.0 · TMDB 6.0']);
  } finally { await page.close(); }
});

test('disabling CUB withdraws pending interests even when the host suspends rendering', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await cards(page, [1, 2, 3]);
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 1;
      document.dispatchEvent(new Event('disable'));
    });
    await page.clock.runFor(100);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2', 'abort 1', 'abort 2']);
  } finally { await page.close(); }
});

test('a same-row activity update rechecks preferences for unmounted titles', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await page.evaluate(() => {
      const row = Object.assign(document.createElement('div'), { className: 'items-line' });
      document.querySelector('.activity')!.replaceChildren(row);
      document.dispatchEvent(new CustomEvent('line', { detail: {
        type: 'toggle', line: { html: row }, data: { results: [1, 2, 3].map(id => ({ id })) },
      } }));
    });
    await page.clock.runFor(100);
    await page.evaluate(() => document.dispatchEvent(new Event('disable')));
    await page.clock.runFor(100);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2', 'abort 1', 'abort 2']);
  } finally { await page.close(); }
});
