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

async function catalog(page: Page, enrich = true) {
  await page.setContent(fixture);
  await page.addStyleTag({ content: `
    body { margin:0 }
    .scroll--over { height:660px; overflow:hidden }
    .items-line { height:470px }
    .card { width:195px; height:370px }
    .card__view { position:relative; height:300px }
  ` });
  const calls = await page.evaluateHandle(enabled => {
    const ids: number[] = [];
    document.querySelector('.activity')!.innerHTML =
      '<div class="activity__body"><div class="scroll scroll--over"><div class="scroll__content"><div id="rows"></div></div></div></div>';
    Object.assign(window.Lampa!, {
      Storage: { field: (name: string) => name === 'poster_ratings_enrich' ? enabled : true },
      Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
      Reguest: class {
        native(url: string, reply: (data: unknown) => void) {
          const id = Number(new URL(url).pathname.split('/').pop());
          ids.push(id);
          reply({ id, imdb_rating: 8.3, kp_rating: 7.6 });
        }
      },
    });
    return ids;
  }, enrich);
  await page.addScriptTag({ path: bundle });
  return () => calls.evaluate(ids => ids.slice());
}

async function mount(page: Page, ids: number[], inline = false) {
  return page.evaluate(async ({ ids, inline }) => {
    const list = document.querySelector('#rows')!;
    for (const id of ids) {
      const row = document.createElement('div');
      row.className = 'items-line';
      row.innerHTML = '<div class="scroll scroll--horizontal"><div class="card"><div class="card__view"></div></div></div>';
      Object.assign(row.querySelector('.card')!, { card_data: { id, vote_average: 8,
        ...(inline ? { imdb_rating: 8.3, kp_rating: 7.6 } : {}) } });
      list.append(row);
    }
    await new Promise(resolve => requestAnimationFrame(resolve));
    return [...list.querySelectorAll('.lampa-poster-ratings')].map(b => b.textContent);
  }, { ids, inline });
}

const full = 'IMDb 8.3 · KP 7.6 · TMDB 8.0';

test('new themed rows with inline scores are complete before their first paint, even well below the viewport', async () => {
  const page = await browser.newPage();
  try {
    const calls = await catalog(page);
    const first = await mount(page, [1, 2, 3, 4, 5, 6, 7], true);
    assert.deepEqual(first, Array(7).fill(full));
    await page.waitForTimeout(420);
    assert.deepEqual(await calls(), []);
  } finally { await page.close(); }
});

test('two upcoming rows inside the clipped vertical scroller are ready on the first frame of a move', async () => {
  const page = await browser.newPage();
  try {
    const calls = await catalog(page);
    await mount(page, [1, 2, 3, 4, 5, 6, 7]);
    await page.waitForTimeout(600);
    const scores = await page.evaluate(async () => {
      document.querySelector<HTMLElement>('#rows')!.style.transform = 'translateY(-940px)';
      await new Promise(resolve => requestAnimationFrame(resolve));
      return [...document.querySelectorAll('.lampa-poster-ratings')].slice(2, 4).map(b => b.textContent);
    });
    assert.deepEqual(scores, [full, full]);
    assert.deepEqual((await calls()).sort((a, b) => a - b), [1, 2, 3, 4]);
    await page.waitForTimeout(550);
    assert.deepEqual((await calls()).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
  } finally { await page.close(); }
});

test('a later row draws the in-memory scores of a duplicate without waiting for intersection or another CUB call', async () => {
  const page = await browser.newPage();
  try {
    const calls = await catalog(page);
    await mount(page, [1]);
    await page.waitForFunction(() => document.querySelector('.lampa-poster-ratings')?.textContent?.includes('KP'), null, { timeout: 1600 });
    const first = await mount(page, [1, 1, 1, 1, 1]);
    assert.deepEqual(first, Array(6).fill(full));
    await page.waitForTimeout(450);
    assert.deepEqual(await calls(), [1]);
  } finally { await page.close(); }
});

test('a row that is removed or leaves the active screen during the delay cannot request scores', async () => {
  const page = await browser.newPage();
  try {
    const calls = await catalog(page);
    await mount(page, [1, 2, 3, 4]);
    await page.waitForTimeout(80);
    await page.evaluate(() => {
      document.querySelectorAll('.items-line')[2]!.remove();
      document.querySelector('.activity')!.classList.remove('activity--active');
      document.dispatchEvent(new CustomEvent('activity', { detail: { type: 'start' } }));
    });
    await page.waitForTimeout(420);
    assert.deepEqual(await calls(), []);
    await page.evaluate(() => {
      document.querySelector('.activity')!.classList.add('activity--active');
      document.dispatchEvent(new CustomEvent('activity', { detail: { type: 'archive' } }));
    });
    await page.waitForTimeout(500);
    assert.deepEqual((await calls()).sort((a, b) => a - b), [1, 2, 4]);
  } finally { await page.close(); }
});

test('CUB disabled still paints the next row from the card without starting a request', async () => {
  const page = await browser.newPage();
  try {
    const calls = await catalog(page, false);
    await mount(page, [1, 2, 3, 4]);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.lampa-poster-ratings').count(), 4);
    assert.deepEqual(await calls(), []);
  } finally { await page.close(); }
});

test('More warms the next two six-column grid rows before scrolling, without fetching the entire grid', async () => {
  const page = await browser.newPage();
  try {
    const calls = await catalog(page);
    await page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>('#rows')!;
      grid.className = 'mapping--grid cols--6';
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(6,1fr);grid-auto-rows:410px';
      for (let id = 1; id <= 40; id++) {
        const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id, vote_average: 8 } });
        card.innerHTML = '<div class="card__view"></div>';
        grid.append(card);
      }
    });
    await page.waitForTimeout(650);
    const first = await page.evaluate(async () => {
      const grid = document.querySelector<HTMLElement>('#rows')!;
      grid.style.transform = 'translateY(-820px)';
      await new Promise(resolve => requestAnimationFrame(resolve));
      return [...grid.querySelectorAll('.card')].slice(12, 24).map(c => c.querySelector('.lampa-poster-ratings')?.textContent);
    });
    assert.deepEqual(first, Array(12).fill(full));
    const warmed = await calls();
    assert.ok(warmed.length >= 24 && warmed.length <= 30, String(warmed));
    assert.equal(new Set(warmed).size, warmed.length);
  } finally { await page.close(); }
});

test('moving right uses preloaded scores for mounted and newly appended cards up to More', async () => {
  const page = await browser.newPage();
  try {
    const calls = await catalog(page);
    await page.evaluate(() => {
      const row = document.createElement('div');
      row.className = 'items-line';
      row.innerHTML = '<div class="scroll scroll--horizontal"><div class="mapping--line" style="display:flex;width:4500px"></div></div>';
      const track = row.querySelector<HTMLElement>('.mapping--line')!;
      const results = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, vote_average: 8 }));
      const append = (from: number, to: number) => {
        for (const data of results.slice(from, to)) {
          const card = Object.assign(document.createElement('div'), { className: 'card', card_data: data });
          card.innerHTML = '<div class="card__view"></div>';
          track.append(card);
        }
      };
      append(0, 7);
      document.querySelector('#rows')!.append(row);
      const event = { type: 'toggle', line: { html: row }, data: { results } };
      document.dispatchEvent(new CustomEvent('line', { detail: event }));
      document.addEventListener('right', () => {
        append(7, 20);
        track.insertAdjacentHTML('beforeend', '<div class="card card-more">More</div>');
        track.style.transform = 'translateX(-2800px)';
      }, { once: true });
    });
    await page.waitForTimeout(750);
    const first = await page.evaluate(async () => {
      const last = document.querySelector('.card:last-child .lampa-poster-ratings')?.textContent;
      document.dispatchEvent(new Event('right'));
      await new Promise(resolve => requestAnimationFrame(resolve));
      const labels = [...document.querySelectorAll('.card')].map(e => e.querySelector('.lampa-poster-ratings')?.textContent ?? null);
      return { last, labels };
    });
    assert.equal(first.last, full);
    assert.deepEqual(first.labels, [...Array<string>(20).fill(full), null]);
    await page.waitForTimeout(420);
    assert.deepEqual((await calls()).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  } finally { await page.close(); }
});

test('leaving a row drops its outstanding background batch, including cards with no DOM yet', async () => {
  const page = await browser.newPage();
  try {
    await catalog(page);
    const log = await page.evaluateHandle(() => {
      const ids: number[] = [];
      const host = window.Lampa!;
      host.Reguest = class {
        native(url: string, reply: (data: unknown) => void) {
          const id = Number(new URL(url).pathname.split('/').pop());
          ids.push(id);
          document.addEventListener('reply', () => reply({ id, imdb_rating: 7 }), { once: true });
        }
      };
      const row = document.createElement('div');
      row.className = 'items-line';
      row.innerHTML = '<div class="card"><div class="card__view"></div></div>';
      document.querySelector('#rows')!.append(row);
      const line = { html: row };
      const data = { results: [null, {}, ...[1, 2, 3, 4].map(id => ({ id }))] };
      for (const detail of [null, { type: 'toggle', line }, { type: 'toggle', line, data }]) {
        document.dispatchEvent(new CustomEvent('line', { detail }));
      }
      document.addEventListener('leave', () => {
        row.remove();
        document.dispatchEvent(new CustomEvent('line', { detail: { type: 'destroy', line } }));
      });
      return ids;
    });
    await page.waitForTimeout(420);
    assert.deepEqual(await log.jsonValue(), [1, 2]);
    await page.evaluate(() => document.dispatchEvent(new Event('leave')));
    await page.waitForTimeout(50);
    await page.evaluate(() => document.dispatchEvent(new Event('reply')));
    await page.waitForTimeout(100);
    assert.deepEqual(await log.jsonValue(), [1, 2]);
  } finally { await page.close(); }
});

test('a distant first-frame preview follows changed settings and recycled cards without a lookup', async () => {
  const page = await browser.newPage();
  try {
    const calls = await catalog(page);
    await mount(page, [1, 2, 3, 4, 5, 6, 7], true);
    await page.evaluate(() => {
      const storage = window.Lampa!.Storage;
      const field = storage.field.bind(storage);
      window.Lampa!.Storage.field = key => key === 'poster_ratings_imdb' ? false : field(key);
      document.dispatchEvent(new CustomEvent('activity', { detail: { type: 'start' } }));
    });
    await page.waitForTimeout(100);
    const last = page.locator('.card').last();
    assert.equal(await last.locator('.lampa-poster-ratings').textContent(), 'KP 7.6 · TMDB 8.0');
    await last.evaluate(card => {
      Object.assign(card, { card_data: { id: 21, kp_rating: 6.8 } });
      card.dispatchEvent(new Event('update'));
    });
    assert.equal(await last.locator('.lampa-poster-ratings').textContent(), 'KP 6.8');
    assert.deepEqual(await calls(), []);
  } finally { await page.close(); }
});
