import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from '@playwright/test';
import { readFeedResponse } from '../../../../src/presentation/lampa/host/feed_index';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';

const fixture = readFileSync(new URL('../../../fixtures/browser/detail_page.html', import.meta.url), 'utf8');
const bundle = fileURLToPath(new URL('../../../../ratemify.js', import.meta.url));
let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

const response = (result: unknown[]) => ({ params: { url: '/api/feed/all' }, data: { result } });
const entry = (id: number, extra: Record<string, unknown> = {}) => ({
  card_id: id, card_type: 'movie', data: { id, poster_path: '/' + id + '.jpg', vote_average: 6, ...extra },
});

test('one image shared by different TMDB titles cannot mix their scores or preload identities', () => {
  const feed = readFeedResponse(response([
    entry(42, { tmdb_id: 1, imdb_rating: 8 }), entry(42, { tmdb_id: 2, kp_rating: 9 }),
  ]))!;
  assert.equal(feed.find('/42.jpg'), null);
  assert.deepEqual(feed.all().map(c => [c.tmdbId, c.imdb, c.kp]), [[1, 8, null], [2, null, 9]]);
});

test('a malformed catalog, card ID or explicit ID cannot poison the next feed entry', () => {
  const broken = { toString: 0 };
  for (const bad of [entry(1, { id: broken }), entry(1, { source: broken }), entry(1, { tmdb_id: broken }),
    { ...entry(1), card_id: broken }]) {
    const feed = readFeedResponse(response([bad, entry(2)]))!;
    assert.equal(feed.find('/2.jpg')?.catalogId, 2);
    assert.deepEqual(feed.all().map(c => c.catalogId), [2]);
  }
});

async function mounted(page: Page) {
  await page.setContent(fixture);
  await page.addScriptTag({ path: bundle });
  await page.evaluate(detail => {
    document.querySelector('.activity')!.innerHTML = '<div class="activity__body"></div>';
    document.dispatchEvent(new CustomEvent('request_secuses', { detail }));
    document.querySelector('.activity__body')!.innerHTML = '<div class="feed-item"><div class="feed-item__head"></div>' +
      '<img class="feed-item__poster-img" src="/1.jpg"></div>';
  }, response([entry(1), entry(2, { vote_average: 7 })]));
  await page.locator('.lpr-feed-score').waitFor({ timeout: 1500 });
}

test('replacing a mounted feed uses the enriched replacement data and drops the stale index', async () => {
  const page = await browser.newPage();
  try {
    await mounted(page);
    await page.evaluate(async detail => {
      const current = document.querySelector('.feed-item')!;
      document.dispatchEvent(new CustomEvent('request_secuses', { detail }));
      await new Promise(resolve => requestAnimationFrame(resolve));
      const data = (detail.data.result[0] as { data: Record<string, unknown> }).data;
      data.poster_path = '/ready.jpg';
      data.vote_average = 7.2;
      const next = current.cloneNode(true) as HTMLElement;
      next.querySelector('.lpr-feed-row')?.remove();
      next.querySelector('img')!.src = '/ready.jpg';
      current.replaceWith(next);
    }, response([entry(10)]));
    assert.deepEqual(await page.locator('.lpr-feed-score').allTextContents(), ['7.2TMDB']);
  } finally { await page.close(); }
});

test('changing, removing and reinserting just a feed image rebinds its badge', async () => {
  const page = await browser.newPage();
  try {
    await mounted(page);
    const scores = page.locator('.lpr-feed-score');
    await page.locator('.feed-item img').evaluate(image => image.setAttribute('src', '/2.jpg'));
    assert.deepEqual(await scores.allTextContents(), ['7.0TMDB']);
    await page.locator('.feed-item img').evaluate(image => image.remove());
    assert.deepEqual(await scores.allTextContents(), []);
    await page.locator('.feed-item').evaluate(item => item.insertAdjacentHTML('beforeend', '<img class="feed-item__poster-img" src="/1.jpg">'));
    assert.deepEqual(await scores.allTextContents(), ['6.0TMDB']);
  } finally { await page.close(); }
});

test('titles with no usable artwork still participate in preload without a visual match', () => {
  const feed = readFeedResponse(response([entry(7, { poster_path: null }), entry(9, { poster_path: 'img_broken.svg' })]))!;
  assert.deepEqual(feed.all().map(c => c.catalogId), [7, 9]);
  assert.equal(feed.find('img_broken.svg'), null);
});

for (const mode of ['remove', 'placeholder']) test(`old artwork change before enrichment keeps the pending feed: ${mode}`, async () => {
  const page = await browser.newPage();
  try {
    await mounted(page);
    await page.evaluate(async ({ detail, mode }) => {
      const current = document.querySelector('.feed-item')!;
      document.dispatchEvent(new CustomEvent('request_secuses', { detail }));
      const old = current.querySelector('img')!;
      if (mode === 'remove') old.remove();
      else old.src = '/img_broken.svg';
      await new Promise(resolve => requestAnimationFrame(resolve));
      Object.assign((detail.data.result[0] as { data: object }).data, { poster_path: '/ready.jpg', vote_average: 7.2 });
      old.remove();
      current.insertAdjacentHTML('beforeend', '<img class="feed-item__poster-img" src="/ready.jpg">');
    }, { detail: response([entry(10)]), mode });
    assert.deepEqual(await page.locator('.lpr-feed-score').allTextContents(), ['7.2TMDB']);
  } finally { await page.close(); }
});

test('a host update or new metadata commits replacement ratings even for identical artwork', async () => {
  const page = await browser.newPage();
  try {
    await mounted(page);
    for (const change of ['update', 'info']) {
      const vote = change === 'update' ? 7.2 : 8.3;
      await page.evaluate(({ detail, change }) => {
        const item = document.querySelector('.feed-item')!;
        document.dispatchEvent(new CustomEvent('request_secuses', { detail }));
        if (change === 'update') item.dispatchEvent(new Event('update'));
        else item.insertAdjacentHTML('beforeend', '<div class="feed-item__info">2026</div>');
      }, { detail: response([entry(1, { vote_average: vote })]), change });
      assert.deepEqual(await page.locator('.lpr-feed-score').allTextContents(), [vote + 'TMDB']);
    }
  } finally { await page.close(); }
});

test('old inline text cannot seed a different movie after artwork changes first', async () => {
  const page = await browser.newPage();
  try {
    await mounted(page);
    await page.locator('.feed-item').evaluate(el => el.insertAdjacentHTML('beforeend',
      '<div class="feed-item__info">2025 / KP 9.0</div>'));
    await page.waitForTimeout(70);
    assert.deepEqual(await page.locator('.lpr-feed-score').allTextContents(), ['9.0KP', '6.0TMDB']);
    await page.locator('.feed-item img').evaluate(image => image.setAttribute('src', '/2.jpg'));
    await page.waitForTimeout(70);
    await page.locator('.feed-item__info').evaluate(el => { el.textContent = '2026'; });
    await page.waitForTimeout(70);
    assert.deepEqual(await page.locator('.lpr-feed-score').allTextContents(), ['7.0TMDB']);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id: 2, vote_average: 7 } });
      card.innerHTML = '<div class="card__view" style="height:40px"></div>';
      document.querySelector('.activity')!.replaceChildren(card);
    });
    await page.locator('.lampa-poster-ratings').waitFor({ timeout: 1500 });
    assert.equal(await page.locator('.lampa-poster-ratings').textContent(), 'TMDB 7.0');
  } finally { await page.close(); }
});

test('metadata arriving before the new artwork must not write the new score under the old movie', async () => {
  const page = await browser.newPage();
  try {
    await mounted(page);
    await page.locator('.feed-item').evaluate(el => el.insertAdjacentHTML('beforeend',
      '<div class="feed-item__info">2026 / KP 9.0</div>'));
    await page.waitForTimeout(70);
    await page.locator('.feed-item img').evaluate(image => image.setAttribute('src', '/2.jpg'));
    await page.waitForTimeout(70);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id: 1, vote_average: 6 } });
      card.innerHTML = '<div class="card__view" style="height:40px"></div>';
      document.querySelector('.activity')!.replaceChildren(card);
    });
    await page.locator('.lampa-poster-ratings').waitFor({ timeout: 1500 });
    assert.equal(await page.locator('.lampa-poster-ratings').textContent(), 'TMDB 6.0');
  } finally { await page.close(); }
});

test('reloading the same title keeps its local inline rating beside a changed TMDB average', async () => {
  const page = await browser.newPage();
  try {
    await mounted(page);
    await page.locator('.feed-item').evaluate(el => el.insertAdjacentHTML('beforeend',
      '<div class="feed-item__info">2025 / KP 9.0</div>'));
    const scores = page.locator('.lpr-feed-score');
    assert.deepEqual(await scores.allTextContents(), ['9.0KP', '6.0TMDB']);
    await page.evaluate(detail => {
      document.dispatchEvent(new CustomEvent('request_secuses', { detail }));
      document.querySelector('.feed-item')!.dispatchEvent(new Event('update'));
    }, response([entry(1, { vote_average: 7.2 })]));
    assert.deepEqual(await scores.allTextContents(), ['9.0KP', '7.2TMDB']);
  } finally { await page.close(); }
});

test('a replacement list without artwork starts its own preload instead of keeping the old one', async () => {
  const page = await browser.newPage();
  try {
    await mounted(page);
    await page.evaluate(detail => {
      document.dispatchEvent(new CustomEvent('request_secuses', { detail }));
      document.querySelector('.activity__body')!.innerHTML = '<div class="feed-item"><div class="feed-item__head"></div></div>';
    }, response([entry(3, { poster_path: null, imdb_rating: 8.3 })]));
    await page.waitForTimeout(80);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id: 3, vote_average: 7 } });
      card.innerHTML = '<div class="card__view" style="height:40px"></div>';
      document.querySelector('.activity')!.replaceChildren(card);
    });
    await page.locator('.lampa-poster-ratings').waitFor({ timeout: 1500 });
    assert.equal(await page.locator('.lampa-poster-ratings').textContent(), 'IMDb 8.3 · TMDB 7.0');
  } finally { await page.close(); }
});
