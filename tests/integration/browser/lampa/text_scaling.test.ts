import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from '@playwright/test';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';

const fixture = readFileSync(new URL('../../../fixtures/browser/detail_page.html', import.meta.url), 'utf8');
const bundle = fileURLToPath(new URL('../../../../ratemify.js', import.meta.url));
const sizes = [85, 100, 105, 110, 115, 120, 125, 130, 150, 175, 200];
let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

// The X5 has a 1280 × 720 layout viewport. Enlarged text changes glyphs independently of em boxes.
async function screen(run: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, isMobile: true });
  try {
    await page.setContent(fixture.replace('<meta charset', '<meta name="viewport" content="width=device-width, initial-scale=1"><meta charset'));
    await page.addStyleTag({ content: `
      body { margin:0; font:15.2px/1 sans-serif }
      .full-start__rate { display:flex;align-items:center;margin-right:1em }
      .full-start__rate > div:first-child { display:flex;justify-content:center;align-items:center }
    ` });
    await run(page);
  } finally { await page.close(); }
}

test('poster scores fit one line through 130% and clear both host marks through 200%', () => screen(async page => {
  await page.evaluate(() => {
    const card = Object.assign(document.createElement('div'), {
      className: 'card', card_data: { id: 1, imdb_rating: 7.9, kp_rating: 7.9, vote_average: 8.4 },
    });
    card.innerHTML = `<div class="card__view" style="position:relative;width:12.75em;height:19em">
      <div class="card__icons" style="position:absolute">Play</div>
      <div class="card__type" style="position:absolute;font-size:.8em">TV</div></div>`;
    document.querySelector('.activity')!.append(card);
  });
  await page.addScriptTag({ path: bundle });
  const badge = page.locator('.lampa-poster-ratings');
  await badge.waitFor();
  const problems = await badge.evaluate((el, sizes) => {
    const view = el.parentElement!;
    const failures: string[] = [];
    for (const size of sizes) for (const width of [12.75, 12.5, 9, 8]) {
      document.body.style.setProperty('-webkit-text-size-adjust', size + '%');
      view.style.width = width + 'em';
      const box = el.getBoundingClientRect();
      const scores = [...el.children].map(c => c.getBoundingClientRect());
      const lines = new Set(scores.map(b => b.top)).size;
      const overlaps = scores.some((b, i) => scores.slice(0, i).some(a =>
        a.bottom > b.top + .1 && a.left < b.right && a.right > b.left));
      const marks = [...view.querySelectorAll('.card__icons,.card__type')];
      if (overlaps || (width >= 12.5 && size <= 130 && lines !== 1) ||
        scores.some(b => b.left < box.left - .5 || b.right > box.right + .5) ||
        marks.some(m => m.getBoundingClientRect().top <= box.bottom)) failures.push(size + '/' + width);
    }
    return failures;
  }, sizes);
  assert.deepEqual(problems, []);
}));

test('the torrent sidebar keeps three scores together through 130% and clears the title at larger sizes', () => screen(async page => {
  await page.evaluate(() => {
    const area = document.querySelector('.activity')!;
    area.innerHTML = `<div class="activity__body"><div class="explorer-card__head" style="display:flex;width:20em">
      <div style="width:7em;height:10.5em"></div><div class="explorer-card__head-rate">8.3</div></div><div id="title">Title</div></div>`;
    const current = { component: 'torrents', activity: { body: area.firstElementChild },
      movie: { id: 2, name: 'Title', vote_average: 8.3, imdb_rating: 8.8, kp_rating: 8.1 } };
    Object.assign(window.Lampa!, { Activity: { active: () => current } });
  });
  await page.addScriptTag({ path: bundle });
  const row = page.locator('.lpr-torrent-row');
  await row.waitFor();
  const problems = await row.evaluate((el, sizes) => sizes.filter(size => {
    document.body.style.setProperty('-webkit-text-size-adjust', size + '%');
    const boxes = [...el.children].map(c => c.getBoundingClientRect());
    const bounds = el.getBoundingClientRect(), title = document.querySelector('#title')!.getBoundingClientRect();
    return boxes.length !== 3 || boxes.some((b, i) => {
      const startsLine = b.top !== boxes[i - 1]?.top;
      return b.bottom > title.top || b.right > bounds.right + .5 ||
        (startsLine && (Math.abs(b.left - bounds.left) > .5 || (size <= 130 && i > 0)));
    });
  }), sizes);
  assert.deepEqual(problems, []);
}));

test('all feed ratings and the original category clear the episode artwork with large text', () => screen(async page => {
  await page.addStyleTag({ content: `
    .feed-item { padding-left:3em;position:relative;width:77em }
    .feed-item__head { display:flex;align-items:center }
    .feed-item__icon { width:2.8em;height:2.8em;margin-right:1em }
    .feed-item__label { font-size:1.1em;padding:.3em .5em }
    .feed-item__right { position:absolute;top:0;right:8%;width:35%;height:20em }
  ` });
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    const area = document.querySelector('.activity')!;
    area.innerHTML = '<div class="activity__body"><div class="feed"></div></div>';
    const result = [{ type: 'episode', card_type: 'tv', card_id: 3,
      data: { id: 3, poster_path: '/series.jpg', imdb_rating: 9, kp_rating: 8.5, vote_average: 8.5 } }];
    document.dispatchEvent(new CustomEvent('request_secuses', { detail: { params: { url: '/api/feed/all' }, data: { result } } }));
    area.querySelector('.feed')!.innerHTML = `<div class="feed-item feed-item--episode">
      <div class="feed-item__head"><div class="feed-item__icon"></div><div class="feed-item__label">New episode</div></div>
      <div class="feed-item__right"><img class="feed-item__poster-img" src="/series.jpg"></div><div class="feed-item__info">2026</div></div>`;
  });
  await page.locator('.lpr-feed-score').nth(2).waitFor();
  const problems = await page.evaluate(sizes => sizes.filter(size => {
    document.body.style.setProperty('-webkit-text-size-adjust', size + '%');
    const left = document.querySelector('.feed-item__right')!.getBoundingClientRect().left;
    const boxes = [...document.querySelectorAll('.lpr-feed-score,.feed-item__label')].map(e => e.getBoundingClientRect());
    return boxes.some(b => b.width === 0 || b.right >= left ||
      (Math.abs(b.top - boxes[0]!.top) > 1 && (size <= 130 || Math.abs(b.left - boxes[0]!.left) > 1)));
  }), sizes);
  assert.deepEqual(problems, []);
}));

test('detail score backgrounds enclose enlarged digits without stretching at regular sizes', () => screen(async page => {
  await page.addStyleTag({ content: '.full-start__status { font-size:1.2em; padding-block:.3em; border:1px solid }' });
  await page.evaluate(() => {
    const row = document.querySelector<HTMLTemplateElement>('#row')!;
    document.querySelector('.full-start-new__right')!.append(row.content.cloneNode(true));
  });
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
      data: { movie: { id: 5, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
  });
  await page.locator('.lpr-detail-score').nth(2).waitFor();
  const problems = await page.evaluate(sizes => {
    const digits = [...document.querySelectorAll('.lpr-detail-score > div:first-child')];
    const nativeHeight = digits[0]!.getBoundingClientRect().height;
    return sizes.filter(size => {
      document.body.style.setProperty('-webkit-text-size-adjust', size + '%');
      const status = document.querySelector('.full-start__status')!.getBoundingClientRect();
      return digits.some(el => {
        const height = el.getBoundingClientRect().height;
        return height < parseFloat(getComputedStyle(el).lineHeight) ||
          (size <= 130 && height !== nativeHeight) || (size === 200 && height > status.height);
      });
    });
  }, sizes);
  assert.deepEqual(problems, []);
}));

test('inline Cardify controls reserve the taller reaction state with enlarged text', () => screen(async page => {
  await page.evaluate(() => {
    document.body.style.setProperty('-webkit-text-size-adjust', '200%');
    const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
    right.parentElement!.classList.add('cardify');
    right.innerHTML = `<div class="cardify__left"><div class="full-start-new__buttons" style="width:20em;height:3.6em">More</div></div>
      <div class="cardify__right"></div>`;
    for (const id of ['reactions', 'row']) right.lastElementChild!.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
  });
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
      data: { movie: { id: 4, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
  });
  await page.locator('.lpr-detail-score').nth(2).waitFor();
  const heights = await page.evaluate(async () => {
    const group = document.querySelector('.full-start-new__reactions')!;
    const panel = document.querySelector('.full-start-new__right')!;
    const heights = [];
    for (const focus of [false, true, false]) {
      group.classList.toggle('focus', focus);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      heights.push(panel.getBoundingClientRect().height);
    }
    return heights;
  });
  assert.ok(Math.max(...heights) - Math.min(...heights) < .5, JSON.stringify(heights));
}));

test('enlarged Cardify titles leave room for ratings on short and ultrawide screens', () => screen(async page => {
  await page.addStyleTag({ content: `
    .cardify { padding:6.5em 1.5em 0 }
    .full-start-new__body { height:80vh;display:flex;align-items:flex-end }
    .full-start-new__right { width:100% }
    .full-start-new__title { font-size:4em;line-height:1.3;white-space:nowrap;overflow:hidden }
    .full-start-new__buttons { width:22em;height:3.6em }
    .cardify__details { min-height:4em }
    @media (max-width:580px) {
      .full-start-new__body { align-items:flex-start }
      .full-start-new__title { font-size:2.8em }
      .full-start-new__rate-line { font-size:.9em }
    }
    @media (max-width:480px) {
      .full-start-new__title { font-size:2.6em;white-space:normal;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical }
    }
  ` });
  await page.evaluate(() => {
    document.body.style.setProperty('-webkit-text-size-adjust', '200%');
    const header = document.querySelector('.full-start-new')!;
    header.classList.add('cardify');
    header.innerHTML = `<div class="full-start-new__body"><div class="full-start-new__left hide"></div>
      <div class="full-start-new__right"><div class="cardify__left"><div class="full-start-new__head">2026</div>
      <div class="full-start-new__title">A very long title occupying the full width of this page</div>
      <div class="cardify__details">Details</div><div class="full-start-new__buttons">More</div></div>
      <div class="cardify__right"></div></div></div>`;
    const panel = header.querySelector('.cardify__right')!;
    for (const id of ['reactions', 'row']) panel.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
    panel.querySelector('.full-start__status')!.textContent = 'In production';
  });
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
      data: { movie: { id: 8, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
  });
  await page.locator('.lpr-detail-score').nth(2).waitFor();
  for (const [width, height] of [[3840, 1080], [568, 320], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    const limits = await page.evaluate(async () => {
      const em = Math.max(innerWidth / 84.17 * 1.05, 10.6);
      document.body.style.fontSize = em + 'px';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      return { title: document.querySelector('.full-start-new__title')!.getBoundingClientRect().top,
        bottom: document.querySelector('.lpr-detail-active')!.getBoundingClientRect().bottom };
    });
    assert.ok(limits.title >= 0 && limits.bottom <= height, JSON.stringify({ width, height, limits }));
  }
}));

test('small CUB reaction counts survive rating replacement and card reuse', () => screen(async page => {
  await page.evaluate(() => {
    const card = Object.assign(document.createElement('div'), {
      className: 'card', card_data: { id: 33, vote_average: 8, cub_hundred_fire: 5 },
    });
    card.innerHTML = '<div class="card__view"><div class="card__vote">5</div></div>';
    document.querySelector('.activity')!.append(card);
  });
  await page.addScriptTag({ path: bundle });
  await page.locator('.lampa-poster-ratings').waitFor();
  const votes = await page.evaluate(async () => {
    const card = document.querySelector('.card')!;
    const vote = card.querySelector('.card__vote')!;
    const results = [];
    for (const count of [1, 5, '10', 0, 'invalid', null]) {
      Object.assign(card, { card_data: { id: 33, vote_average: 8, cub_hundred_fire: count } });
      vote.textContent = Number(count) > 0 ? String(count) : '8.0';
      card.dispatchEvent(new Event('update'));
      await new Promise(resolve => requestAnimationFrame(resolve));
      results.push(getComputedStyle(vote).display !== 'none');
    }
    return results;
  });
  assert.deepEqual(votes, [true, true, true, false, false, false]);
}));

async function mountFeed(page: Page) {
  await page.addStyleTag({ content: `
    .feed-item__info { font-size:1.3em }
    @media (max-width:580px) { .feed-item__info { font-size:1.1em } }
  ` });
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    document.querySelector('.activity')!.innerHTML = `<div class="feed-item">
      <div class="feed-item__head"></div><div class="feed-item__body"><div class="feed-item__info">1994 / IMDB 8.5</div></div></div>`;
  });
  await page.locator('.lpr-feed-metadata').waitFor({ timeout: 2000 });
}

test('the replacement year uses the native feed breakpoint', () => screen(async page => {
  await mountFeed(page);
  for (const width of [581, 580, 427]) {
    await page.setViewportSize({ width, height: 320 });
    const font = (selector: string) => page.locator(selector).evaluate(el => getComputedStyle(el).fontSize);
    assert.equal(await font('.lpr-feed-metadata'), await font('.feed-item__info'));
  }
}));

test('removing the native feed info removes its previous year and inline scores', () => screen(async page => {
  await mountFeed(page);
  await page.locator('.feed-item__info').evaluate(el => el.remove());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await page.locator('.lpr-feed-metadata,.lpr-feed-row').count(), 0);
  await page.locator('.feed-item__body').evaluate(el => {
    el.innerHTML = '<div class="feed-item__info">2026 / KP 7.3</div>';
  });
  assert.equal(await page.locator('.lpr-feed-metadata').textContent({ timeout: 1000 }), '2026');
}));

async function cardify(page: Page, width: number, height: number, text: number) {
  await page.setViewportSize({ width, height });
  await page.addStyleTag({ content: `
    .cardify { padding:6.5em 1.5em 0 }
    .full-start-new__body { display:flex;height:80vh;align-items:flex-end }
    .full-start-new__right { width:100% }
    .full-start-new__title { font-size:4em;line-height:1.3;overflow:hidden;white-space:nowrap;margin-bottom:.2em }
    .full-start-new__buttons { display:flex }
    .full-start__button { flex:none;height:3.6em;padding:0 2.5em }
    .full-start__button:not(.focus) span { display:none }
    .cardify__details { min-height:3em }
    .reaction__count { font-weight:600 }
    @media (max-width:580px) {
      .full-start-new__body { align-items:flex-start }
      .full-start-new__title { font-size:2.8em }
      .full-start-new__rate-line { font-size:.9em }
    }
    @media (max-width:480px) {
      .full-start-new__right { margin:0 -1.5em;padding:1.5em }
      .full-start-new__title { font-size:2.6em;white-space:normal;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical }
    }
  ` });
  await page.evaluate(text => {
    document.body.style.fontSize = Math.max(innerWidth / 84.17, 10.6) + 'px';
    document.body.style.setProperty('-webkit-text-size-adjust', text + '%');
    const header = document.querySelector('.full-start-new')!;
    header.classList.add('cardify');
    header.innerHTML = `<div class="full-start-new__body"><div class="full-start-new__left hide"></div>
      <div class="full-start-new__right"><div class="cardify__left">
        <div class="full-start-new__head">2026, Countries</div>
        <div class="full-start-new__title">A very long movie title taking up several lines</div>
        <div class="cardify__details">02:38 · Adventure | Action | Fantasy</div>
        <div class="full-start-new__buttons"><div class="full-start__button"><span>Watch</span></div>
          <div class="full-start__button"><span>My saved movies</span></div>
          <div class="full-start__button"><span>React</span></div><div class="full-start__button focus">…</div>
        </div></div><div class="cardify__right"></div></div></div>`;
    const panel = header.querySelector('.cardify__right')!;
    for (const id of ['reactions', 'row']) panel.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
    const group = panel.querySelector('.full-start-new__reactions')!;
    for (let i = 0; i < 3; i++) group.append(group.firstElementChild!.cloneNode(true));
    panel.querySelectorAll('.reaction__count').forEach(el => { el.textContent = '607'; });
  }, text);
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
      data: { movie: { id: 8, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
  });
  await page.locator('.lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
}

test('Cardify reserves the widest action label before focus and keeps the panel edges stable', () => screen(async page => {
  await cardify(page, 1280, 720, 175);
  const states = await page.evaluate(async () => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const actions = document.querySelectorAll('.full-start__button,.full-start-new__reactions');
    const states = [];
    for (const active of [3, 1, 0, 2, 4, 3]) {
      actions.forEach((action, i) => action.classList.toggle('focus', i === active));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const buttons = rect('.full-start-new__buttons'), icon = rect('.reaction'), status = rect('.full-start__status');
      states.push([Math.round(icon.left - buttons.left), Math.round(buttons.right - status.right),
        Math.round(buttons.top), Math.round(status.top), icon.top >= buttons.bottom]);
    }
    return states;
  });
  for (const state of states) {
    assert.equal(state[4], true, JSON.stringify(states));
    assert.deepEqual(state.slice(0, 2), [0, 0], JSON.stringify(states));
    assert.deepEqual(state, states[0]);
  }
}));

test('a separate Cardify row keeps native reaction and counter spacing when there is room', () => screen(async page => {
  await cardify(page, 1280, 720, 200);
  const spaces = await page.evaluate(() => {
    const group = document.querySelector('.full-start-new__reactions')!;
    group.classList.add('focus');
    const [a, b] = [...group.querySelectorAll('.reaction')].map(e => e.getBoundingClientRect());
    const count = getComputedStyle(group.querySelector('.reaction__count')!);
    return [b!.left - a!.right, parseFloat(count.paddingLeft), parseFloat(count.paddingRight)];
  });
  assert.ok(Math.abs(spaces[0]! - 15.21) < .1 && spaces.slice(1).every(n => Math.abs(n - 8.36) < .1), JSON.stringify(spaces));
}));

test('Cardify keeps the native title size on a short screen with enough space', () => screen(async page => {
  await cardify(page, 568, 320, 100);
  const size = await page.locator('.full-start-new__title').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(Math.abs(size - 2.8 * 10.6) < .1, String(size));
}));

test('small Cardify viewports keep ratings and focused reactions above the bottom edge', () => screen(async page => {
  await cardify(page, 427, 320, 200);
  for (const [width, height] of [[427, 320], [427, 341], [457, 343], [328, 472], [341, 455]] as const) {
    await page.setViewportSize({ width, height });
    for (const focus of [false, true]) {
      const bottom = await page.evaluate(async focus => {
        document.querySelector('.full-start-new__reactions')!.classList.toggle('focus', focus);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        return Math.max(...[...document.querySelectorAll('.reaction,.lpr-detail-score,.full-start__pg,.full-start__status')]
          .map(el => el.getBoundingClientRect().bottom));
      }, focus);
      assert.ok(bottom <= height, JSON.stringify({ width, height, focus, bottom }));
    }
  }
}));

test('Cardify never budgets for an action caption and expanded reactions at the same time', () => screen(async page => {
  await cardify(page, 1280, 720, 130);
  const positions = await page.evaluate(async () => {
    const group = document.querySelector('.full-start-new__reactions')!;
    const actions = document.querySelectorAll('.full-start__button');
    const panel = document.querySelector('.cardify__right')!;
    group.querySelectorAll('.reaction__count').forEach(el => { el.textContent = '1.2K'; });
    const positions = [];
    for (const expanded of [false, true]) {
      actions.forEach((action, i) => action.classList.toggle('focus', !expanded && i === 1));
      group.classList.toggle('focus', expanded);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const buttons = actions[0]!.parentElement!.getBoundingClientRect();
      positions.push(panel.getBoundingClientRect().top < buttons.bottom);
    }
    return positions;
  });
  assert.deepEqual(positions, [true, true]);
}));

test('a focused Cardify action cannot push its neighbors outside a narrow screen', () => screen(async page => {
  await cardify(page, 320, 568, 200);
  const end = await page.evaluate(() => {
    const actions = document.querySelectorAll('.full-start__button');
    actions.forEach((action, i) => action.classList.toggle('focus', i === 1));
    return actions[3]!.getBoundingClientRect().right;
  });
  assert.ok(end <= 320, String(end));
}));

test('wrapped genres on a short Cardify screen leave room for the visible status', () => screen(async page => {
  await cardify(page, 427, 320, 200);
  await page.addStyleTag({ content: `
    .full-start-new__details { display:flex;flex-wrap:wrap;font-size:1.1em;margin-bottom:1em }
    .full-start-new__details span { margin:.45em }
    .full-start-new__rate-line { padding-top:1.3em }
  ` });
  const result = await page.evaluate(async () => {
    document.querySelector('.cardify__details')!.innerHTML = `<div class="full-start-new__details">
      <span>02:38</span><span>Action | Adventure | Fantasy</span></div>`;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return document.querySelector('.full-start__status')!.getBoundingClientRect().bottom;
  });
  assert.ok(result <= 320, String(result));
}));

test('the smallest landscape Cardify panel can use the scroll inset without covering navigation', () => screen(async page => {
  await cardify(page, 427, 320, 200);
  await page.addStyleTag({ content: `
    .full-start-new__right { position:relative }
    .cardify__details { min-height:5.7em }
    .full-start-new__head { font-size:1.2em }
  ` });
  const result = await page.evaluate(async () => {
    document.querySelector('.full-start__status')!.textContent = 'In production';
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { top: document.querySelector('.full-start-new__head')!.getBoundingClientRect().top,
      bottom: document.querySelector('.full-start__status')!.getBoundingClientRect().bottom };
  });
  assert.ok(result.top >= 4 * 10.6 && result.bottom <= 320, JSON.stringify(result));
}));

test('a late hidden action takes no width and narrow stacked reactions only compress as needed', () => screen(async page => {
  await cardify(page, 1280, 720, 100);
  const rows = await page.evaluate(async () => {
    const buttons = document.querySelector('.full-start-new__buttons')!;
    const controls = document.querySelector<HTMLElement>('.full-start-new__right')!;
    const group = document.querySelector('.full-start-new__reactions')!;
    buttons.insertAdjacentHTML('beforeend', '<div class="full-start__button hide"><span>Unavailable subscription action</span></div>');
    group.classList.add('focus');
    const changes = [];
    for (const width of [80, 46, 44, 42, 40, 38, 36, 34, 80]) {
      controls.style.width = width + 'em';
      controls.style.flex = 'none';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const [a, b] = [...group.querySelectorAll('.reaction')].map(e => e.getBoundingClientRect());
      const gap = (b!.left - a!.right) / parseFloat(getComputedStyle(controls).fontSize);
      changes.push({ width, gap, below: a!.top >= buttons.getBoundingClientRect().bottom });
    }
    return changes;
  });
  assert.ok(rows.some(row => row.below && row.gap > .41 && row.gap < .99), JSON.stringify(rows));
  assert.equal(rows[0]!.below, false);
  assert.deepEqual(rows[0], rows[rows.length - 1]);
}));

test('removing reactions still reserves space for the widest visible action', () => screen(async page => {
  await cardify(page, 1280, 720, 200);
  const positions = await page.evaluate(async () => {
    document.querySelector('.full-start-new__reactions')!.remove();
    const actions = document.querySelectorAll('.full-start__button');
    const positions = [];
    for (const active of [3, 1, 3]) {
      actions.forEach((action, i) => action.classList.toggle('focus', i === active));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      positions.push(actions[0]!.getBoundingClientRect().top);
    }
    return positions;
  });
  assert.ok(Math.max(...positions) - Math.min(...positions) < .5, JSON.stringify(positions));
}));

test('when reactions wrap inside a separate panel the certification stays anchored', () => screen(async page => {
  await cardify(page, 640, 360, 150);
  const jumps = await page.evaluate(async () => {
    const controls = document.querySelector<HTMLElement>('.full-start-new__right')!;
    const group = controls.querySelector('.full-start-new__reactions')!;
    const age = controls.querySelector('.full-start__pg')!;
    const jumps = [];
    for (const width of [53, 49, 44, 39, 36, 34]) {
      controls.style.width = width + 'em';
      controls.style.flex = 'none';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const before = age.getBoundingClientRect();
      group.classList.add('focus');
      const after = age.getBoundingClientRect();
      if (Math.abs(before.top - after.top) > .5 || Math.abs(before.left - after.left) > .5) {
        jumps.push({ width, before, after });
      }
      group.classList.remove('focus');
    }
    return jumps;
  });
  assert.deepEqual(jumps, []);
}));

test('removing a feed body without artwork also drops the inline scores from the retained header', () => screen(async page => {
  await mountFeed(page);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.lpr-feed-row').count(), 1);
  await page.locator('.feed-item__body').evaluate(el => el.remove());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await page.locator('.lpr-feed-row').count(), 0);
}));
