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

async function settings(page: Page, stall = false) {
  await page.route('https://lampa.test/**', route => route.fulfill({ contentType: 'text/html', body: fixture }));
  await page.goto('https://lampa.test/');
  await page.clock.install();
  const log = await page.evaluateHandle(stall => {
    const calls: string[] = [];
    const host = window.Lampa!;
    const flags: Record<string, unknown> = {
      poster_ratings_enrich: true, poster_ratings_imdb: true, poster_ratings_kp: true, tmdb_proxy_api: '', proxy_tmdb: true,
    };
    host.SettingsApi.addParam = ({ param, onChange }) => {
      document.addEventListener(param.name, event => {
        flags[param.name] = (event as CustomEvent).detail;
        onChange();
      });
    };
    document.addEventListener('route', event => {
      flags.tmdb_proxy_api = 'https://proxy.test';
      flags.proxy_tmdb = (event as CustomEvent).detail;
    });
    Object.assign(host, {
      Storage: { field: (name: string) => flags[name] }, Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
      Reguest: class {
        native(url: string, reply: (value: unknown) => void) {
          const id = Number(new URL(url).pathname.split('/').pop());
          calls.push('host ' + id);
          reply({ id, imdb_rating: 7 });
        }
      },
    });
    window.fetch = async (input, options) => {
      const id = Number(new URL((input instanceof Request ? input.url : input.toString())).pathname.split('/').pop());
      calls.push('direct ' + id);
      if (stall) {
        options!.signal!.addEventListener('abort', () => calls.push('abort ' + id));
        return new Promise<Response>(() => {});
      }
      return Response.json({ id, imdb_rating: 8, kp_rating: 7.5 });
    };
    return calls;
  }, stall);
  await page.addScriptTag({ path: bundle });
  return () => log.evaluate(list => list.slice());
}

async function change(page: Page, name: string, value: unknown) {
  await page.evaluate(({ name, value }) => document.dispatchEvent(new CustomEvent(name, { detail: value })), { name, value });
  await page.clock.runFor(60);
}

async function mount(page: Page, id: number) {
  await page.evaluate(id => {
    const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id, vote_average: 6 } });
    card.innerHTML = '<div class="card__view" style="height:100px"><div class="card__vote">6</div></div>';
    document.querySelector('.activity')!.replaceChildren(card);
  }, id);
  await page.waitForTimeout(100);
  await page.clock.runFor(400);
}

test('the CUB setting cancels feed work for mounted and unmounted titles without a navigation event', async () => {
  const page = await browser.newPage();
  try {
    const calls = await settings(page, true);
    await page.evaluate(() => {
      const row = document.querySelector('.activity')!;
      row.innerHTML = '<div class="activity__body"></div>';
      const result = [1, 2, 3].map(id => ({ card_id: id, card_type: 'movie', data: { id, poster_path: '/' + id + '.jpg' } }));
      document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: '/api/feed/all' }, data: { result } } }));
      row.firstElementChild!.innerHTML = '<div class="feed-item"><div class="feed-item__head"></div><img class="feed-item__poster-img" src="/1.jpg"></div>';
    });
    await page.waitForTimeout(100);
    await page.clock.runFor(350);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2']);
    await change(page, 'poster_ratings_enrich', false);
    assert.deepEqual((await calls()).sort(), ['abort 1', 'abort 2', 'direct 1', 'direct 2']);
    await page.clock.runFor(7000);
    assert.equal((await calls()).length, 4);
  } finally { await page.close(); }
});

test('a saved API proxy uses the host only while enabled, including string preferences', async () => {
  const page = await browser.newPage();
  try {
    const calls = await settings(page);
    for (const [id, value] of [[1, true], [2, false], [3, 'false'], [4, 'true']] as const) {
      await change(page, 'route', value);
      await mount(page, id);
      assert.match(await page.locator('.lampa-poster-ratings').innerText(), id === 1 || id === 4 ? /IMDb 7.0/ : /IMDb 8.0/);
    }
    assert.deepEqual(await calls(), ['host 1', 'direct 2', 'direct 3', 'host 4']);
  } finally { await page.close(); }
});

test('each source combination redraws one badge and clearing with CUB off removes only cached scores', async () => {
  const page = await browser.newPage();
  try {
    const calls = await settings(page);
    await mount(page, 5);
    const badge = page.locator('.lampa-poster-ratings');
    await page.getByText('KP 7.5', { exact: true }).waitFor({ timeout: 1500 });
    const check = async (expected: string) => {
      assert.deepEqual(await badge.allTextContents(), [expected]);
      assert.equal(await page.locator('.card__vote').isVisible(), false);
    };
    await check('IMDb 8.0 · KP 7.5 · TMDB 6.0');
    await change(page, 'poster_ratings_imdb', false);
    await check('KP 7.5 · TMDB 6.0');
    await change(page, 'poster_ratings_kp', 'false');
    await check('TMDB 6.0');
    await change(page, 'poster_ratings_imdb', true);
    await check('IMDb 8.0 · TMDB 6.0');
    await change(page, 'poster_ratings_kp', true);
    await change(page, 'poster_ratings_enrich', false);
    await check('IMDb 8.0 · KP 7.5 · TMDB 6.0');
    await change(page, 'poster_ratings_clear', null);
    await page.waitForFunction(() => document.querySelector('.lampa-poster-ratings')?.textContent === 'TMDB 6.0', null, { timeout: 1500 });
    await page.clock.runFor(700);
    await check('TMDB 6.0');
    assert.deepEqual(await calls(), ['direct 5']);
    await change(page, 'poster_ratings_enrich', true);
    await page.clock.runFor(400);
    await check('IMDb 8.0 · KP 7.5 · TMDB 6.0');
    assert.deepEqual(await calls(), ['direct 5', 'direct 5']);
  } finally { await page.close(); }
});

test('re-enabling sources observes changes made while both toggles were off and preserves other rows', async () => {
  const page = await browser.newPage();
  try {
    const calls = await settings(page);
    await change(page, 'poster_ratings_enrich', false);
    await page.evaluate(() => {
      const area = document.querySelector('.activity')!;
      for (const imdb_rating of [7, 8]) {
        const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id: 1, imdb_rating } });
        card.innerHTML = '<div class="card__view" style="height:40px"></div>';
        area.append(card);
      }
    });
    const badges = page.locator('.lampa-poster-ratings');
    await badges.nth(1).waitFor({ timeout: 1600 });
    await page.waitForTimeout(100);
    await change(page, 'poster_ratings_imdb', false);
    await change(page, 'poster_ratings_kp', false);
    assert.deepEqual(await badges.allTextContents(), []);
    await change(page, 'poster_ratings_imdb', true);
    assert.deepEqual(await badges.allTextContents(), ['IMDb 8.0', 'IMDb 8.0']);
    await change(page, 'poster_ratings_imdb', false);
    await page.locator('.card').first().evaluate(card => {
      Object.assign(card, { card_data: { id: 1, imdb_rating: 8.4 } });
      card.dispatchEvent(new Event('update'));
    });
    await page.clock.runFor(60);
    await change(page, 'poster_ratings_imdb', true);
    await page.waitForTimeout(100);
    assert.deepEqual(await badges.allTextContents(), ['IMDb 8.4', 'IMDb 8.4']);
    assert.deepEqual(await calls(), []);
  } finally { await page.close(); }
});

test('changing KP must not replay old IMDb scores from the same horizontal list', async () => {
  const page = await browser.newPage();
  try {
    await settings(page);
    await change(page, 'poster_ratings_enrich', false);
    await page.evaluate(() => {
      const area = document.querySelector('.activity')!;
      area.innerHTML = '<div class="items-line"></div>';
      const row = area.firstElementChild!;
      const data = { results: [{ id: 1, imdb_rating: 7 }] };
      document.dispatchEvent(new CustomEvent('line', { detail: { type: 'toggle', line: { html: row }, data } }));
    });
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id: 1, imdb_rating: 9 } });
      card.innerHTML = '<div class="card__view" style="height:40px"></div>';
      document.querySelector('.activity')!.append(card);
    });
    const badge = page.locator('.lampa-poster-ratings');
    await badge.waitFor({ timeout: 1500 });
    await page.waitForTimeout(100);
    assert.equal(await badge.textContent(), 'IMDb 9.0');
    await change(page, 'poster_ratings_kp', false);
    await page.waitForTimeout(100);
    assert.equal(await badge.textContent(), 'IMDb 9.0');
    const refocus = (value: number) => page.evaluate(imdb_rating => {
      const row = document.querySelector('.items-line')!;
      document.dispatchEvent(new CustomEvent('line', { detail: {
        type: 'toggle', line: { html: row }, data: { results: [{ id: 1, imdb_rating }] },
      } }));
    }, value);
    await refocus(7);
    await page.waitForTimeout(100);
    assert.equal(await badge.textContent(), 'IMDb 9.0');
    await refocus(8.5);
    await page.waitForTimeout(100);
    assert.equal(await badge.textContent(), 'IMDb 8.5');
  } finally { await page.close(); }
});
