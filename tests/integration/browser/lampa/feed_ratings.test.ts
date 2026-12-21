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

test('feed headers combine native and TMDB scores without duplicating or losing metadata', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      // Lampa 3.5.3 replaces append with a single-child implementation.
      HTMLElement.prototype.append = function (child) {
        this.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      };
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      const row = document.querySelector('.activity')!;
      row.innerHTML = '<div class="activity__body"><div class="feed"></div></div>';
      const entry = (id: number, type: string, poster: string, average: number) => ({
        card_id: id, card_type: 'tv', type, data: { id, source: 'tmdb', poster_path: poster, vote_average: average },
      });
      const result = [entry(7, 'now', '/old.jpg', 10), entry(8, 'trailer', '/other.jpg', 8.2)];
      document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: 'https://cub.test/api/feed/all' }, data: { result } } }));
      // Lampa enriches the response with current TMDB values before drawing its first page.
      result[0] = entry(7, 'now', '/show.jpg', 7.2);
      const feed = row.querySelector('.feed')!;
      feed.innerHTML = `<div class="feed-item feed-item--now">
        <div class="feed-item__head"><div class="feed-item__icon"></div><div class="feed-item__label">New</div></div>
        <img class="feed-item__poster-img" src="https://img.test/w500/show.jpg">
        <div class="feed-item__body"><div class="feed-item__title">Show</div>
        <div class="feed-item__info">2026 - USA / IMDB 7.0 / KP 6.7</div></div></div>`;
    });
    const native = page.locator('.feed-item__info').first();
    const badge = page.locator('.lpr-feed-score').first();
    await badge.waitFor({ timeout: 1200 });
    const headers = page.locator('.feed-item__head');
    assert.deepEqual(await headers.first().locator('.full-start__rate').allTextContents(), ['7.0IMDB', '6.7KP', '7.2TMDB']);
    assert.equal(await headers.first().locator('.lpr-feed-row + .feed-item__label').count(), 1);
    assert.equal(await native.isVisible(), false);
    assert.equal(await native.textContent(), '2026 - USA / IMDB 7.0 / KP 6.7');
    assert.deepEqual(await page.locator('.feed-item__body').innerText().then(s => s.split(/\s+/)),
      ['Show', '2026', '-', 'USA']);
    await page.evaluate(() => {
      document.querySelector('.feed')!.insertAdjacentHTML('beforeend', `<div class="feed-item feed-item--trailer">
        <div class="feed-item__head"><div class="feed-item__icon"></div><div class="feed-item__label">Trailer</div></div>
        <img class="feed-item__poster-img" src="https://img.test/w500/other.jpg">
        <div class="feed-item__minicard"><div class="feed-item__info">2025</div></div></div>
        <div class="feed-item feed-item--now"><div class="feed-item__head"><div class="feed-item__label">New</div></div><div class="feed-item__info">2020 - UK</div></div>`);
    });
    await headers.nth(1).locator('.lpr-feed-score').waitFor({ timeout: 1200 });
    assert.deepEqual(await headers.nth(1).locator('.lpr-feed-score').allTextContents(), ['8.2TMDB']);
    assert.equal(await page.locator('.feed-item__minicard').innerText(), '2025');
    assert.equal(await headers.last().locator('.lpr-feed-row').count(), 0);
    assert.ok(await page.locator('.feed-item__info').last().isVisible());
  } finally { await page.close(); }
});

test('ambiguous artwork keeps inline ratings and a rebuilt feed row restores the same badge', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      const row = document.querySelector('.activity')!;
      row.innerHTML = '<div class="activity__body"></div>';
      const entry = (id: number) => ({ card_id: id, card_type: 'movie', data: { id, poster_path: '/same.jpg', vote_average: 8 } });
      for (const result of [null, [null, {}, entry(1), entry(2), entry(1)]]) {
        document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: '/api/feed/all' }, data: { result } } }));
      }
      row.firstElementChild!.innerHTML = `<div class="feed-item"><div class="feed-item__head"><div class="feed-item__label">New</div></div><img class="feed-item__poster-img" src="/same.jpg">
        <div class="feed-item__body"><div class="feed-item__info">2026 - Spain / KP 7.3</div></div></div>`;
    });
    const badge = page.locator('.lpr-feed-score');
    await badge.waitFor({ timeout: 1200 });
    assert.equal(await badge.textContent(), '7.3KP');
    await page.locator('.lpr-feed-row').evaluate(el => el.remove());
    await badge.waitFor({ timeout: 1200 });
    assert.deepEqual(await badge.allTextContents(), ['7.3KP']);
    const info = page.locator('.feed-item__info');
    await info.evaluate(el => { el.textContent = '2026 - Spain'; });
    await badge.waitFor({ state: 'detached', timeout: 1200 });
    assert.ok(await info.isVisible());
  } finally { await page.close(); }
});

test('all feed formats align their scores after the icon at the same height as the category', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      document.body.style.cssText = 'font:15.2px/1 sans-serif;margin:0';
      const style = document.createElement('style');
      style.textContent = `
        .feed-item { padding-left:3em; position:relative; margin-bottom:2em }
        .feed-item__head { display:flex; align-items:center; margin-bottom:1em }
        .feed-item__label { font-size:1.1em; padding:.3em .5em; border-radius:.3em }
        .feed-item__icon { width:2.8em; height:2.8em; margin-right:1em }
        .feed-item__minicard { position:absolute; right:0; top:3em }
        .feed-item__body { padding-left:3.8em }
        .full-start__rate { margin-right:1em }
      `;
      document.head.appendChild(style);
      const feed = document.querySelector('.activity')!;
      for (const type of ['now', 'episode', 'trailer', 'uhd', 'now_playing', 'popular', 'top']) {
        const mini = type === 'episode' || type === 'trailer';
        feed.insertAdjacentHTML('beforeend', `<div class="feed-item feed-item--${type}">
          <div class="feed-item__head"><div class="feed-item__icon"></div><div class="feed-item__label feed-item__label--${type}">${type}</div></div>
          <div class="${mini ? 'feed-item__minicard' : 'feed-item__body'}">
            <div class="feed-item__info">2026 - Spain / IMDB 8.1 / KP 7.5</div>
          </div></div>`);
      }
    });
    const nativeLabels = () => [...document.querySelectorAll('.feed-item__label')].map(label => {
      const style = getComputedStyle(label);
      return [label.outerHTML, style.font, style.padding, style.borderRadius, style.backgroundColor,
        style.color, style.width, style.height];
    });
    const before = await page.evaluate(nativeLabels);
    await page.addScriptTag({ path: bundle });
    await page.locator('.lpr-feed-row').nth(6).waitFor({ timeout: 1500 });
    assert.deepEqual(await page.evaluate(nativeLabels), before, 'Lampa owns the category label and its appearance');
    const layout = await page.evaluate(() => [...document.querySelectorAll('.feed-item')].map(item => {
      const category = item.querySelector('.feed-item__label')!;
      const label = category.getBoundingClientRect();
      const text = [...item.querySelectorAll('.lpr-feed-score > div')];
      const categoryFont = getComputedStyle(category).fontSize;
      const textAligned = text.length === 4 && text.every(el => getComputedStyle(el).fontSize === categoryFont);
      const scores = [...item.querySelectorAll('.feed-item__head .full-start__rate')].map(score => score.getBoundingClientRect());
      const gaps = scores.map((score, i) => (scores[i + 1] ?? label).left - score.right);
      return {
        left: scores[0]?.left, total: scores.length, beforeLabel: scores.every(b => b.right < label.left),
        textAligned, evenSpacing: gaps.every(gap => Math.abs(gap - 9.88) < .1),
        aligned: scores.every(b => Math.abs(b.top - label.top) < .1 && Math.abs(b.bottom - label.bottom) < .1),
      };
    }));
    assert.equal(layout.length, 7);
    for (const item of layout) assert.deepEqual(item, {
      left: layout[0]!.left, total: 2, beforeLabel: true, textAligned: true, evenSpacing: true, aligned: true,
    });
  } finally { await page.close(); }
});

test('all seven feed categories clear the artwork at every Lampa interface scale', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.setContent(fixture);
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      const css = document.createElement('style');
      css.textContent = `
        body { margin:0; font:15.2px/1 sans-serif }
        .feed-item { padding-left:3em; position:relative; margin-bottom:2em }
        .feed-item__head { display:flex; align-items:center }
        .feed-item__icon { width:2.8em; margin-right:1em }
        .feed-item__label { font-size:1.1em; padding:.3em .5em; white-space:nowrap }
        .feed-item__right { position:absolute; top:0; right:8%; width:20%; height:3em }
        .feed-item--episode .feed-item__right, .feed-item--trailer .feed-item__right { width:35% }
      `;
      document.head.appendChild(css);
      document.querySelector('.activity')!.innerHTML = '<div class="activity__body"><div class="feed"></div></div>';
      const types = ['top', 'now_playing', 'uhd', 'popular', 'trailer', 'episode', 'now'];
      const result = types.map((type, i) => ({
        card_type: 'tv', card_id: i + 1, type,
        data: { id: i + 1, source: 'tmdb', poster_path: '/' + type + '.jpg', vote_average: 10, imdb_rating: 10, kp_rating: 10 },
      }));
      document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: '/api/feed/all' }, data: { result } } }));
      for (const [type, name] of types.map((t, i) => [t, ['Top', 'Watching now', 'In high quality', 'Popular', 'Trailers', 'New episode', 'New'][i]])) {
        document.querySelector('.feed')!.insertAdjacentHTML('beforeend', `<div class="feed-item feed-item--${type}">
          <div class="feed-item__head"><div class="feed-item__icon"></div><div class="feed-item__label">${name}</div></div>
          <div class="feed-item__right"><img class="feed-item__poster-img" src="/${type}.jpg"></div>
          <div class="feed-item__info">2026</div></div>`);
      }
    });
    await page.locator('.lpr-feed-score').nth(20).waitFor({ timeout: 1500 });
    const violations = await page.evaluate(() => {
      const feed = document.querySelector<HTMLElement>('.feed')!;
      const problems: string[] = [];
      for (const width of [640, 720, 768, 854, 1280]) {
        for (const scale of [.9, 1, 1.05]) {
          const em = Math.max(width / 84.17 * scale, 10.6);
          feed.style.cssText = 'font-size:' + em + 'px;width:' + (width - 3 * em) + 'px';
          for (const item of feed.querySelectorAll('.feed-item')) {
            const label = item.querySelector('.feed-item__label')!.getBoundingClientRect();
            const image = item.querySelector('.feed-item__right')!.getBoundingClientRect();
            const boxes = [...item.querySelectorAll('.lpr-feed-score')].map(e => e.getBoundingClientRect());
            const aligned = boxes.every((b, i) => Math.abs(b.top - label.top) < .1 &&
              Math.abs(b.height - label.height) < .1 && Math.abs((boxes[i + 1] ?? label).left - b.right - .65 * em) < .1);
            if (!aligned || label.right >= image.left) problems.push([width, scale, item.className, image.left - label.right].join(' '));
          }
        }
      }
      return problems;
    });
    assert.deepEqual(violations, []);
  } finally { await page.close(); }
});

test('opening a feed prepares the full response, including later pages, before scrolling', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      Object.assign(window.Lampa!, {
        Storage: { field: () => true }, Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
        Reguest: class {
          native(url: string, reply: (value: unknown) => void) {
            const id = Number(new URL(url).pathname.split('/').pop());
            document.dispatchEvent(new CustomEvent('lookup', { detail: id }));
            reply({ id, imdb_rating: 8.2, kp_rating: 7.3 });
          }
        },
      });
    });
    await page.addScriptTag({ path: bundle });
    const requests = await page.evaluateHandle(() => {
      const ids: number[] = [];
      document.addEventListener('lookup', e => ids.push((e as CustomEvent<number>).detail));
      const activity = document.querySelector('.activity')!;
      activity.innerHTML = '<div class="activity__body"><div class="feed"></div></div>';
      const result = [1, 2, 1, 3, 4].map(id => ({
        card_id: id, card_type: 'movie', data: { id, poster_path: '/' + id + '.jpg', vote_average: 6,
          ...(id === 4 ? { imdb_rating: 8.1, kp_rating: 7.2 } : {}) },
      }));
      document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: '/api/feed/all' }, data: { result } } }));
      const feed = activity.querySelector('.feed')!;
      const append = (id: number) => feed.insertAdjacentHTML('beforeend', `<div class="feed-item" style="height:1000px">
        <div class="feed-item__head"><div class="feed-item__label">New</div></div>
        <img class="feed-item__poster-img" src="/${id}.jpg"><div class="feed-item__info">2026</div></div>`);
      append(1);
      append(2);
      document.addEventListener('next-page', () => append(3));
      return ids;
    });
    await page.locator('.feed-item').first().locator('.lpr-feed-score').nth(2).waitFor({ timeout: 1800 });
    await page.waitForTimeout(400);
    assert.deepEqual(await requests.evaluate(ids => ids.slice().sort((a, b) => a - b)), [1, 2, 3]);
    const labels = ['8.2IMDB', '7.3KP', '6.0TMDB'];
    assert.deepEqual(await page.locator('.feed-item').nth(1).locator('.lpr-feed-score').allTextContents(), labels);
    const firstFrame = await page.evaluate(async () => {
      document.dispatchEvent(new Event('next-page'));
      await new Promise(resolve => requestAnimationFrame(resolve));
      return [...document.querySelectorAll('.feed-item:last-child .lpr-feed-score')].map(e => e.textContent);
    });
    assert.deepEqual(firstFrame, labels);
    await page.locator('.feed-item').last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    assert.deepEqual(await requests.evaluate(ids => ids.slice().sort((a, b) => a - b)), [1, 2, 3]);
  } finally { await page.close(); }
});

test('leaving the feed cancels queued lookups, and coming back uses completed work', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    const requests = await page.evaluateHandle(() => {
      const ids: number[] = [];
      Object.assign(window.Lampa!, {
        Storage: { field: () => true }, Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
        Reguest: class {
          native(url: string, reply: (value: unknown) => void) {
            const id = Number(new URL(url).pathname.split('/').pop());
            ids.push(id);
            if (id < 3) document.addEventListener('reply', () => reply({ id, imdb_rating: 8 }), { once: true });
            else reply({ id, kp_rating: 7 });
          }
        },
      });
      return ids;
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.querySelector('.activity')!.innerHTML = '<div class="activity__body"><div class="feed"></div></div>';
      const result = [1, 2, 3].map(id => ({
        card_id: id, card_type: 'tv', data: { id, poster_path: '/' + id + '.jpg', vote_average: 6 },
      }));
      document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: '/api/feed/all' }, data: { result } } }));
      document.querySelector('.feed')!.innerHTML = result.map(({ card_id: id }) => `<div class="feed-item">
        <div class="feed-item__head"><div class="feed-item__label">New</div></div>
        <img class="feed-item__poster-img" src="/${id}.jpg"></div>`).join('');
    });
    await page.waitForFunction(ids => ids.length === 2, requests, { timeout: 1500 });
    await page.waitForTimeout(350);
    const switchScreen = async (active: boolean) => page.evaluate(async active => {
      document.querySelector('.activity')!.classList.toggle('activity--active', active);
      document.dispatchEvent(new CustomEvent('activity', { detail: { type: active ? 'archive' : 'start' } }));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, active);
    await switchScreen(false);
    await page.evaluate(() => document.dispatchEvent(new Event('reply')));
    await page.waitForTimeout(100);
    assert.deepEqual(await requests.evaluate(ids => ids.slice()), [1, 2]);
    assert.deepEqual(await page.locator('.lpr-feed-score').allTextContents(), ['6.0TMDB', '6.0TMDB', '6.0TMDB']);
    await switchScreen(true);
    await page.waitForFunction(() => document.querySelectorAll('.lpr-feed-score').length === 6, null, { timeout: 1800 });
    assert.deepEqual(await requests.evaluate(ids => ids.slice()), [1, 2, 3]);
    assert.deepEqual(await page.locator('.lpr-feed-score').allTextContents(),
      ['8.0IMDB', '6.0TMDB', '8.0IMDB', '6.0TMDB', '7.0KP', '6.0TMDB']);
  } finally { await page.close(); }
});

test('two stalled feed lookups release both slots and keep known scores during backoff', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.clock.install();
    const log = await page.evaluateHandle(() => {
      const ids: number[] = [];
      Object.assign(window.Lampa!, {
        Storage: { field: () => true }, Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
        Reguest: class {
          native(url: string, reply: (value: unknown) => void) {
            const id = Number(new URL(url).pathname.split('/').pop());
            ids.push(id);
            if (id > 2) reply({ id, kp_rating: 7 });
          }
        },
      });
      return ids;
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.querySelector('.activity')!.innerHTML = '<div class="activity__body"><div class="feed"></div></div>';
      const result = [1, 2, 3, 4].map(id => ({
        card_id: id, card_type: 'movie', data: { id, poster_path: '/' + id + '.jpg', imdb_rating: 8.5 },
      }));
      document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: '/api/feed/all' }, data: { result } } }));
      document.querySelector('.feed')!.innerHTML = result.map(({ card_id: id }) => `<div class="feed-item">
        <div class="feed-item__head"><div class="feed-item__label">New</div></div>
        <img class="feed-item__poster-img" src="/${id}.jpg"></div>`).join('');
    });
    await page.waitForFunction(ids => ids.length >= 2, log, { timeout: 1500 });
    assert.deepEqual(await log.evaluate(ids => ids.slice()), [1, 2]);
    await page.clock.runFor(6500);
    await page.evaluate(() => document.querySelectorAll('.feed-item').forEach(item => item.dispatchEvent(new Event('visible'))));
    await page.clock.runFor(500);
    assert.deepEqual(await log.evaluate(ids => ids.slice()), [1, 2, 3, 4]);
    assert.deepEqual(await page.locator('.lpr-feed-score').allTextContents(),
      ['8.5IMDB', '8.5IMDB', '8.5IMDB', '7.0KP', '8.5IMDB', '7.0KP']);
  } finally { await page.close(); }
});
