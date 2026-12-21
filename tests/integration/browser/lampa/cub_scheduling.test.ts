import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Browser } from '@playwright/test';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';
import { cards, setup } from '../../../fixtures/browser/cub_browser';

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

test('the open detail and onscreen feed entry overtake a mounted offscreen item in the real bundle', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await page.evaluate(() => {
      const row = document.querySelector('.activity')!;
      row.innerHTML = '<div class="activity__body"><div class="feed"></div></div>';
      const result = [1, 2, 3, 4, 5].map(id => ({
        card_id: id, card_type: 'movie', data: { id, poster_path: '/' + id + '.jpg', vote_average: 6 },
      }));
      document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: '/api/feed/all' }, data: { result } } }));
      row.querySelector('.feed')!.innerHTML = '<div class="feed-item"><div class="feed-item__head"></div></div>';
    });
    await page.waitForTimeout(70);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2']);
    await page.evaluate(() => {
      const row = document.querySelector('.activity')!;
      row.querySelector('.feed')!.innerHTML = [3, 4].map(id => `<div class="feed-item" style="position:absolute;top:${id === 3 ? 2500 : 20}px">
        <div class="feed-item__head"><div class="feed-item__label">New</div></div>
        <img class="feed-item__poster-img" src="/${id}.jpg"></div>`).join('');
      row.insertAdjacentHTML('beforeend', '<div class="full-start-new"><div class="full-start-new__rate-line" style="height:40px"></div></div>');
      document.dispatchEvent(new CustomEvent('full', {
        detail: { type: 'complite', body: row, data: { movie: { id: 5 } } },
      }));
    });
    await page.waitForTimeout(100);
    await page.clock.runFor(450);
    const promoted = ['direct 1', 'direct 2', 'abort 1', 'direct 5', 'direct 4'];
    assert.deepEqual((await calls()).slice(0, promoted.length), promoted);
    await page.evaluate(() => document.dispatchEvent(new Event('late')));
    await page.clock.runFor(300);
    assert.deepEqual(await calls(), [...promoted, 'direct 1', 'direct 3']);
  } finally { await page.close(); }
});

test('fast scrolling across 100 posters never exceeds two live requests or starts discarded queued jobs', async () => {
  const page = await browser.newPage();
  try {
    await setup(page, 'normal');
    const stats = await page.evaluateHandle(() => {
      const counts = { active: 0, peak: 0, started: 0, stopped: 0 };
      window.fetch = async (input, options) => {
        const id = Number((input instanceof Request ? input.url : input.toString()).split('?')[0]!.split('/').pop());
        counts.started++;
        counts.peak = Math.max(counts.peak, ++counts.active);
        if (id === 101) {
          counts.active--;
          return Response.json({ id, imdb_rating: 9 });
        }
        options!.signal!.addEventListener('abort', () => { counts.active--; counts.stopped++; });
        return await new Promise<Response>(() => {});
      };
      return counts;
    });
    for (let first = 1; first <= 100; first += 10) {
      await cards(page, Array.from({ length: 10 }, (_, n) => first + n));
    }
    await cards(page, [101]);
    assert.deepEqual(await stats.jsonValue(), { active: 0, peak: 2, started: 21, stopped: 20 });
    assert.equal(await page.locator('.lampa-poster-ratings').textContent(), 'IMDb 9.0');
  } finally { await page.close(); }
});

test('the first blocked route and its native retry share a single six-second deadline', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await page.evaluate(() => {
      window.fetch = async () => {
        await new Promise(resolve => setTimeout(resolve, 4000));
        throw new TypeError('CORS');
      };
    });
    await cards(page, [1, 2, 3]);
    await page.clock.runFor(4500);
    assert.deepEqual(await calls(), ['host 1', 'host 2']);
    await page.clock.runFor(1800);
    assert.deepEqual(await calls(), ['host 1', 'host 2', 'host 3']);
  } finally { await page.close(); }
});

test('a late native failure after navigation cannot penalize the next visit for five minutes', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stalledHost');
    await cards(page, [1]);
    await cards(page, []);
    await page.clock.runFor(6100);
    await cards(page, [1]);
    assert.deepEqual(await calls(), ['host 1', 'host 1']);
  } finally { await page.close(); }
});
