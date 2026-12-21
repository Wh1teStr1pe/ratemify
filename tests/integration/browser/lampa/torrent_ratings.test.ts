import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Browser, type Page } from '@playwright/test';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';

const fixture = readFileSync(new URL('../../../fixtures/browser/detail_page.html', import.meta.url), 'utf8');
const bundle = fileURLToPath(new URL('../../../../ratemify.js', import.meta.url));
let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

async function mount(page: Page, cardify: boolean) {
  await page.setContent(fixture);
  await page.addStyleTag({ content: `
    .explorer__left { width:27% }
    .explorer__card { padding-left:1.5em }
    .explorer-card__head { display:flex;align-items:flex-start;margin-bottom:3.3em }
    .explorer-card__head-left { width:7em;height:10.5em;flex-shrink:0;margin-right:1.5em }
    .explorer-card__head-rate { display:flex;margin-top:1em }
    .full-start__rate { border-radius:.3em;background:rgba(0,0,0,.15);margin-right:1em }
  ` });
  await page.evaluate(cardify => {
    const area = document.querySelector('.activity')!;
    if (cardify) area.classList.add('cardify');
    area.innerHTML = '<div class="activity__body"><div class="explorer__left"><div class="explorer__card">' +
      '<div class="explorer-card__head"><div class="explorer-card__head-left"></div><div class="explorer-card__head-body">' +
      '<div>2018 - US</div><div class="explorer-card__head-rate"><svg></svg><span>8.3</span></div>' +
      '<div class="explorer-card__head-age">18+</div></div></div><div class="explorer-card__title">Title</div></div></div></div>';
    const activity = { body: area.firstElementChild };
    let current: unknown;
    Object.assign(window.Lampa!, { Activity: { active: () => current } });
    document.addEventListener('navigate', e => {
      current = { activity, component: 'torrents', ...(e as CustomEvent).detail };
      document.dispatchEvent(new CustomEvent('activity', { detail: { type: 'start' } }));
    });
    document.dispatchEvent(new CustomEvent('navigate', { detail: {
      movie: { id: 21, name: 'Title', vote_average: 8.3, imdb_rating: 8.8, kp_rating: 8.1 },
    } }));
  }, cardify);
  await page.addScriptTag({ path: bundle });
}

for (const theme of ['default', 'Cardify']) {
  test(theme + ' torrent sidebar replaces the star below the poster at every interface scale', async () => {
    const page = await browser.newPage();
    try {
      await mount(page, theme === 'Cardify');
      const native = page.locator('.explorer-card__head-rate');
      const scores = page.locator('.explorer-card__head .full-start__rate');
      await scores.nth(2).waitFor({ timeout: 1400 });
      assert.deepEqual(await scores.allTextContents(), ['8.8IMDB', '8.1KP', '8.3TMDB']);
      assert.equal(await native.isVisible(), false);
      assert.equal(await native.textContent(), '8.3');
      assert.equal(await page.locator('.explorer-card__head-age').isVisible(), true);
      const failures = await page.evaluate(() => {
        const area = document.querySelector<HTMLElement>('.activity')!;
        const box = (selector: string) => area.querySelector(selector)!.getBoundingClientRect();
        const problems: string[] = [];
        for (const width of [640, 720, 768, 854, 1280, 1920, 3840]) for (const scale of [0.9, 1, 1.05]) {
          const em = Math.max(width / 84.17 * scale, 10.6);
          area.style.cssText = 'width:' + width + 'px;font-size:' + em + 'px';
          const poster = box('.explorer-card__head-left'), title = box('.explorer-card__title'), head = box('.explorer-card__head');
          const size = parseFloat(getComputedStyle(area.querySelector('.full-start__rate')!).fontSize);
          if (width >= 854 && Math.abs(size - em * 1.45) > 0.02) problems.push('font ' + width + '/' + scale);
          const boxes = [...area.querySelectorAll('.full-start__rate')].map(e => e.getBoundingClientRect());
          if (!boxes.every((r, i) => r.top >= poster.bottom && r.bottom <= title.top && r.right <= head.right + 0.1 &&
            r.left >= poster.left && r.top === boxes[0]!.top && (!i || r.left > boxes[i - 1]!.right))) problems.push(width + '/' + scale);
        }
        return problems;
      });
      assert.deepEqual(failures, []);
    } finally { await page.close(); }
  });
}

test('the torrent row preserves detail gaps, shares only label space and wraps with 2px to spare', async () => {
  const page = await browser.newPage({ isMobile: true });
  try {
    await mount(page, false);
    const row = page.locator('.lpr-torrent-row');
    await row.waitFor();
    const samples = await row.evaluate(el => {
      const header = el.parentElement!;
      header.style.lineHeight = '1.4';
      document.body.style.setProperty('-webkit-text-size-adjust', '175%');
      // Use the same scores with Lampa's detail layout as a reference.
      const reference = el.cloneNode(true) as HTMLElement;
      reference.className = 'full-start-new__rate-line lpr-detail-active';
      header.after(reference);
      const box = (e: Element) => e.getBoundingClientRect();
      const bounds = (e: Element) => [...e.children].map(box);
      const baseline = bounds(reference);
      const gap = baseline[1]!.left - baseline[0]!.right;
      const natural = baseline[2]!.right - baseline[0]!.left;
      function measure(width: number) {
        header.style.width = width + 'px';
        const scores = bounds(el);
        return {
          gap: scores[1]!.left - scores[0]!.right,
          centered: [...el.children].every(score => {
            const label = score.lastElementChild!;
            const range = document.createRange();
            range.selectNodeContents(label);
            const text = range.getBoundingClientRect();
            return Math.abs((text.left - box(label).left) - (box(label).right - text.right)) < .1;
          }),
          saved: scores.map((s, i) => baseline[i]!.width - s.width),
          clearance: box(header).right - Math.max(...scores.map(s => s.right)),
          wrap: scores[2]!.top > scores[0]!.top,
          aligned: scores[2]!.left === box(header).left,
        };
      }
      return { gap, wide: measure(natural + 30), tight: measure(natural - 10),
        near: measure(natural + 1), wrapped: measure(natural * .78), restored: measure(natural + 30) };
    });
    for (const sample of [samples.wide, samples.tight, samples.near, samples.wrapped, samples.restored]) {
      assert.ok(Math.abs(sample.gap - samples.gap) < .1, 'torrent gap ' + sample.gap + ', detail gap ' + samples.gap);
      assert.ok(sample.clearance >= 2, 'missing edge clearance');
      assert.ok(sample.centered, 'uneven label padding');
    }
    assert.ok(samples.wide.saved.every(px => Math.abs(px) < .1));
    assert.deepEqual(samples.restored, samples.wide);
    assert.ok(!samples.tight.wrap && samples.tight.saved.every(px => Math.abs(px - 4) < .2));
    assert.ok(!samples.near.wrap && samples.near.clearance < 2.2);
    assert.ok(samples.wrapped.wrap && samples.wrapped.aligned);
    assert.ok(samples.wrapped.saved.every(px => Math.abs(px) < .1));
  } finally { await page.close(); }
});

test('a narrow sidebar wraps three perfect scores but keeps a lone pair together', async () => {
  const page = await browser.newPage({ isMobile: true });
  try {
    await mount(page, false);
    await page.evaluate(() => {
      document.body.style.setProperty('-webkit-text-size-adjust', '200%');
      document.dispatchEvent(new CustomEvent('navigate', { detail: {
        movie: { id: 25, name: 'Perfect', vote_average: 10, imdb_rating: 10, kp_rating: 10 },
      } }));
    });
    const row = page.locator('.lpr-torrent-row');
    await page.waitForFunction(() => document.querySelector('.lpr-torrent-row')?.textContent === '10.0IMDB10.0KP10.0TMDB');
    const measurements = await row.evaluate(el => {
      const header = el.parentElement!;
      header.style.lineHeight = '1.4';
      const bounds = () => [...el.children].map(c => c.getBoundingClientRect());
      header.style.width = '40em';
      const wide = bounds();
      header.style.width = wide[1]!.right - wide[0]!.left + 'px';
      const wrapped = bounds();
      return { wide: wide.map(b => b.width), wrapped: wrapped.map(b => b.width),
        lines: new Set(wrapped.map(b => b.top)).size };
    });
    assert.equal(measurements.lines, 3);
    assert.deepEqual(measurements.wrapped, measurements.wide);
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('navigate', { detail: {
        movie: { id: 26, name: 'Pair', imdb_rating: 10, kp_rating: 10 },
      } }));
    });
    await page.waitForFunction(() => document.querySelector('.lpr-torrent-row')?.textContent === '10.0IMDB10.0KP');
    assert.ok(await row.evaluate(el => el.firstElementChild!.getBoundingClientRect().top ===
      el.lastElementChild!.getBoundingClientRect().top));
  } finally { await page.close(); }
});

test('reusing the sidebar follows only its active movie and restores the original vote', async () => {
  const page = await browser.newPage();
  try {
    await mount(page, false);
    const scores = page.locator('.explorer-card__head .full-start__rate');
    const original = await page.locator('.explorer-card__head-rate').elementHandle();
    await scores.nth(2).waitFor({ timeout: 1400 });
    const go = async (detail: object, expected: string[]) => {
      await page.evaluate(detail => document.dispatchEvent(new CustomEvent('navigate', { detail })), detail);
      await page.waitForFunction(labels => JSON.stringify([...document.querySelectorAll('.explorer-card__head .full-start__rate')]
        .map(e => e.textContent)) === JSON.stringify(labels), expected, { timeout: 1800 });
    };
    const movie = { id: 22, imdb_rating: 8, vote_average: 7 };
    await go({ card: movie }, ['8.0IMDB', '7.0TMDB']);
    await go({ component: 'other', movie }, []);
    assert.ok(await original.isVisible());
    await go({ movie, activity: { body: null } }, []);
    await go({ movie: { id: 23, kp_rating: 9 } }, ['9.0KP']);
    await go({ movie: null }, []);
    assert.ok(await original.isVisible());
    assert.equal(await original.textContent(), '8.3');
  } finally { await page.close(); }
});

test('the first torrent frame reuses detail scores before the visibility callback', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const area = document.querySelector('.activity')!;
      area.innerHTML = '<div class="activity__body"><div class="full-start-new"><div class="full-start-new__rate-line"></div></div></div>';
      const activity = { body: area.firstElementChild };
      const card = { id: 21, name: 'Title', vote_average: 8.3, imdb_rating: 8.8, kp_rating: 8.1 };
      let active: object = { activity, component: 'full', card };
      Object.assign(window.Lampa!, { Activity: { active: () => active } });
      document.addEventListener('open-torrents', () => {
        active = { activity, component: 'torrents', movie: { id: 21, name: 'Title', vote_average: 8.3 } };
        activity.body!.innerHTML = '<div class="explorer-card__head"><div class="explorer-card__head-rate">8.3</div></div>';
        document.dispatchEvent(new CustomEvent('activity', { detail: { type: 'start' } }));
      });
    });
    await page.addScriptTag({ path: bundle });
    await page.locator('.full-start-new .lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
    const first = await page.evaluate(async () => {
      document.dispatchEvent(new Event('open-torrents'));
      await new Promise(resolve => requestAnimationFrame(resolve));
      return [...document.querySelectorAll('.explorer-card__head .full-start__rate')].map(e => e.textContent);
    });
    assert.deepEqual(first, ['8.8IMDB', '8.1KP', '8.3TMDB']);
  } finally { await page.close(); }
});

test('a same-turn handoff works before either screen intersects and never leaks across titles or resets', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      // Hold all visibility callbacks, including the first one, without relying on timer ordering.
      Object.defineProperty(window, 'IntersectionObserver', { value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } });
      const area = document.querySelector('.activity')!;
      area.innerHTML = '';
      let active: object;
      let showKp = true;
      window.Lampa!.Storage.field = key => key === 'poster_ratings_kp' ? showKp : !key.endsWith('_enrich');
      window.Lampa!.Activity = { active: () => active };
      document.addEventListener('navigate-now', event => {
        const { component, movie, archive, kp } = (event as CustomEvent<{
          component: string; movie: object; archive?: boolean; kp?: boolean;
        }>).detail;
        showKp = kp !== false;
        const body = document.createElement('div');
        body.className = 'activity__body';
        area.replaceChildren(body);
        active = { component, movie, activity: { body } };
        if (component === 'full') body.innerHTML = '<div class="full-start-new"><div class="full-start-new__rate-line"></div></div>';
        if (component === 'torrents') body.innerHTML = '<div class="explorer-card__head"><div class="explorer-card__head-rate">7.9</div></div>';
        const send = (type: string) => document.dispatchEvent(new CustomEvent('activity', { detail: { type, component } }));
        send('start');
        if (archive) send('archive');
        if (component === 'full') document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body, data: { movie } } }));
      });
    });
    await page.addScriptTag({ path: bundle });
    const check = (options: { movie?: object; via?: string; clear?: boolean; kp?: boolean; archive?: boolean }) =>
      page.evaluate(async opts => {
        const navigate = (component: string, movie: object) =>
          document.dispatchEvent(new CustomEvent('navigate-now', { detail: { ...opts, component, movie } }));
        navigate('full', { id: 21, media_type: 'tv', imdb_rating: 8.8, kp_rating: 8.1, vote_average: 8.3 });
        const before = [...document.querySelectorAll('.lpr-detail-score')].map(e => e.textContent);
        if (opts.via) navigate(opts.via, {});
        if (opts.clear) document.dispatchEvent(new Event('clear-cache'));
        navigate('torrents', { id: 21, media_type: 'tv', vote_average: 7.9, ...opts.movie });
        await new Promise(resolve => requestAnimationFrame(resolve));
        const after = [...document.querySelectorAll('.lpr-torrent-row .lpr-detail-score')].map(e => e.textContent);
        return { before, after };
      }, options);
    const complete = await check({});
    assert.deepEqual(complete.before, ['8.8IMDB', '8.1KP', '8.3TMDB']);
    assert.deepEqual(complete.after, ['8.8IMDB', '8.1KP', '7.9TMDB']);
    assert.deepEqual((await check({ archive: true, movie: { imdb_rating: 9.1 } })).after, ['9.1IMDB', '8.1KP', '7.9TMDB']);
    assert.deepEqual((await check({ kp: false })).after, ['8.8IMDB', '7.9TMDB']);
    for (const options of [{ movie: { id: 22 } }, { movie: { media_type: 'movie' } }, { via: 'main' }, { clear: true }]) {
      assert.deepEqual((await check(options)).after, ['7.9TMDB']);
    }
    await check({});
    await page.evaluate(() => document.dispatchEvent(new Event('clear-cache')));
    await page.waitForFunction(() => document.querySelectorAll('.lpr-torrent-row .lpr-detail-score').length === 1,
      null, { timeout: 1500 });
    assert.equal(await page.locator('.lpr-torrent-row').textContent(), '7.9TMDB');
  } finally { await page.close(); }
});
