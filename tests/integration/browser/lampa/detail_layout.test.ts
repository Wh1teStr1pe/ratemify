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

for (const theme of ['default', 'Cardify'] as const) {
  test(theme + ' preserves reactions, status and spacing across rating changes', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    try {
      await page.setContent(fixture);
      await page.evaluate(theme => {
        const clone = (id: string) => document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true);
        const right = document.querySelector('.full-start-new__right')!;
        if (theme === 'Cardify') {
          right.parentElement!.classList.add('cardify');
          const panel = document.createElement('div');
          panel.className = 'cardify__right';
          right.append(panel);
          panel.append(clone('reactions'), clone('row'));
        } else {
          right.append(clone('row'), clone('reactions'));
          right.querySelector('.full-start-new__rate-line')!.prepend(clone('standard-ratings'));
        }
      }, theme);
      const reactions = await page.locator('.full-start-new__reactions').elementHandle();
      const original = await reactions.evaluate(el => el.outerHTML);
      await page.addScriptTag({ path: bundle });

      const titles = [
        { id: 1, imdb: '8.6', kp: '8.3', labels: ['8.6 IMDB', '8.3 KP', '8.3 TMDB'] },
        { id: 2, imdb: '8.6', kp: null, labels: ['8.6 IMDB'] },
        { id: 3, imdb: null, kp: '8.3', labels: ['8.3 KP'] },
        { id: 4, imdb: null, kp: null, labels: [] },
        { id: 1, imdb: null, kp: null, labels: ['8.6 IMDB', '8.3 KP', '8.3 TMDB'] },
      ];
      for (const { id, imdb, kp, labels } of titles) {
        await page.evaluate(movie => {
          document.dispatchEvent(new CustomEvent('full', {
            detail: { type: 'complite', body: document.querySelector('.activity'), data: { movie } },
          }));
        }, { id, media_type: 'tv', imdb_rating: imdb, kp_rating: kp, vote_average: id === 1 ? 8.25 : null });
        const expected = [...labels];
        if (!expected.length && theme === 'default') expected.push('8.0');
        expected.push('17+', 'Completed');
        const row = page.locator('.full-start-new__rate-line');
        if (labels.length) {
          await row.locator('.lpr-detail-score').first().waitFor({ timeout: 1500 });
          assert.equal(await row.locator('.lpr-detail-score.full-start__rate').count(), labels.length);
        }
        // The first render runs from a real IntersectionObserver callback.
        await page.waitForFunction(labels => {
          const visible = [...document.querySelectorAll<HTMLElement>('.full-start-new__rate-line > *')]
            .filter(el => el.offsetWidth > 0).map(el => el.innerText.trim().replace(/\s+/g, ' '));
          return JSON.stringify(visible) === JSON.stringify(labels);
        }, expected, { timeout: 2000 });
        assert.equal(await reactions.evaluate(el => el.isConnected && el.outerHTML), original);
        assert.equal(await row.locator('.lpr-detail-score').count(), labels.length);
        assert.deepEqual(await row.locator('.lpr-detail-score > div').allTextContents(), labels.flatMap(label => label.split(' ')));
        if (labels.length) {
          const gaps = await row.evaluate(element => {
            const items = [...element.querySelectorAll('.lpr-detail-score, .full-start__pg, .full-start__status')];
            const em = parseFloat(getComputedStyle(element).fontSize);
            return items.slice(1).map((item, i) =>
              (item.getBoundingClientRect().left - items[i]!.getBoundingClientRect().right) / em);
          });
          for (const gap of gaps.slice(0, -2)) assert.ok(Math.abs(gap - .65) < .02, 'Between scores: ' + gap);
          for (const gap of gaps.slice(-2)) assert.ok(Math.abs(gap - 1.12) < .02, 'Between groups: ' + gap);
        }
        if (theme === 'Cardify' && labels.length) {
          const leader = await page.locator('.reaction:visible').first().boundingBox();
          const first = await row.locator('.lpr-detail-score').first().boundingBox();
          assert.ok(leader && first && first.x > leader.x + leader.width && Math.abs(first.y + first.height / 2 - leader.y - leader.height / 2) < 1);
        }
        for (const badge of await row.locator('.lpr-detail-score > div').all()) {
          assert.ok(await badge.evaluate(el => {
            const range = document.createRange();
            const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
            if (!text) return false;
            range.selectNodeContents(text);
            const box = el.getBoundingClientRect();
            const lines = range.getClientRects();
            return lines.length === 1 && lines[0]!.left >= box.left - 1 && lines[0]!.right <= box.right + 1;
          }), 'Each source and score fits on one line inside its badge');
        }
        const transition = await reactions.evaluate(group => {
          const line = document.querySelector('.full-start-new__rate-line')!;
          const badges = [...line.querySelectorAll('.lpr-detail-score')];
          const visible = () => [...line.children].filter(e => e.getBoundingClientRect().width).map(e => e.textContent);
          const before = visible();
          group.classList.add('focus');
          const focused = visible();
          group.classList.remove('focus');
          return { before, focused, after: visible(), retained: badges.every(e => e.parentNode === line) };
        });
        assert.deepEqual(transition.focused, theme === 'Cardify' ? ['17+', 'Completed'] : transition.before);
        assert.deepEqual(transition.after, transition.before);
        assert.ok(transition.retained);
        const visibleReactions = page.locator('.reaction:visible');
        assert.deepEqual(await visibleReactions.locator('.reaction__count').allTextContents(),
          theme === 'Cardify' ? ['154'] : ['154', '44']);
        const items = await row.locator(':scope > :visible').all();
        items.push(...await visibleReactions.all());
        const boxes = await Promise.all(items.map(item => item.boundingBox()));
        for (const [index, box] of boxes.entries()) {
          assert.ok(box && box.width > 0 && box.height > 0);
          assert.ok(box.x >= 0 && box.x + box.width <= 1280 && box.y >= 0 && box.y + box.height <= 720);
          for (const other of boxes.slice(0, index)) {
            assert.ok(other && (box.x >= other.x + other.width || other.x >= box.x + box.width ||
              box.y >= other.y + other.height || other.y >= box.y + box.height), 'Visible detail elements overlap');
          }
        }
      }
    } finally { await page.close(); }
  });
}

test('default details keep the rating row intact with reactions disabled, enabled and removed again', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
      right.append(document.querySelector<HTMLTemplateElement>('#row')!.content.cloneNode(true));
      right.firstElementChild!.prepend(document.querySelector<HTMLTemplateElement>('#standard-ratings')!.content.cloneNode(true));
      right.insertAdjacentHTML('beforeend', '<div class="full-start-new__buttons"><button>Watch</button></div>');
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
        data: { movie: { id: 1, media_type: 'movie', vote_average: 8, imdb_rating: 7.5, kp_rating: 7.8 } } } }));
    });
    const row = page.locator('.full-start-new__rate-line');
    await row.locator('.lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
    for (const width of [1280, 720, 640]) {
      const states = await page.evaluate(async width => {
        const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
        // Lampa leaves 17em for the poster, 3em after it and 1.5em on each side.
        const em = Math.max(width / 84.17, 10.6);
        right.style.cssText = 'font-size:' + em + 'px;width:' + (width - 23 * em) + 'px';
        const buttons = right.querySelector('.full-start-new__buttons')!;
        const measure = async () => {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const bounds = right.getBoundingClientRect();
          const items = [...right.querySelectorAll<HTMLElement>('.full-start-new__rate-line > *')].filter(el => el.offsetWidth);
          const boxes = items.map(el => el.getBoundingClientRect());
          return {
            labels: items.map(el => el.innerText.replace(/\s+/g, ' ')),
            start: boxes[0]!.left - bounds.left,
            gaps: boxes.slice(1).map((b, i) => (b.left - boxes[i]!.right) / em),
            fits: boxes.every((b, i) => b.right <= bounds.right && b.bottom <= buttons.getBoundingClientRect().top &&
              (i === 0 || b.left > boxes[i - 1]!.right)),
          };
        };
        const disabled = await measure();
        buttons.before(document.querySelector<HTMLTemplateElement>('#reactions')!.content.cloneNode(true));
        buttons.insertAdjacentHTML('beforeend', '<button class="button--reaction">React</button>');
        right.querySelector('.reaction__count')!.textContent = '100.1K';
        const enabled = await measure();
        right.querySelector('.full-start-new__reactions')!.remove();
        right.querySelector('.button--reaction')!.remove();
        return [disabled, enabled, await measure()] as const;
      }, width);
      assert.deepEqual(states[0].labels, ['7.5 IMDB', '7.8 KP', '8.0 TMDB', '17+', 'Completed']);
      assert.equal(states[0].start, 0);
      const expectedGaps = [.65, .65, 1.12, 1.12];
      states[0].gaps.forEach((gap, i) => assert.ok(Math.abs(gap - expectedGaps[i]!) < .02, 'Gap ' + i + ': ' + gap));
      assert.ok(states[0].fits, 'Default layout at width ' + width);
      assert.deepEqual(states[1], states[0]);
      assert.deepEqual(states[2], states[0]);
    }
  } finally { await page.close(); }
});

test('Cardify wraps the reaction and scores below the controls and reserves the actual count width', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      document.body.style.margin = '0';
      const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
      right.parentElement!.classList.add('cardify');
      right.innerHTML = '<div class="cardify__left"><div style="width:29em;height:3.6em">Watch</div></div><div class="cardify__right"></div>';
      const panel = right.querySelector('.cardify__right')!;
      for (const id of ['reactions', 'row']) panel.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
      panel.querySelector('.full-start__status')!.textContent = 'In production';
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
        data: { movie: { id: 1, vote_average: 8, imdb_rating: 7.5, kp_rating: 7.8 } } } }));
    });
    await page.locator('.lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
    const types = ['think', 'fire', 'nice', 'bore', 'shit', 'future'];
    await page.evaluate(types => {
      const group = document.querySelector('.full-start-new__reactions')!;
      const template = group.firstElementChild!;
      group.replaceChildren(...types.map(type => {
        const item = template.cloneNode(true) as HTMLElement;
        item.querySelector('.reaction')!.className = 'reaction reaction--' + type;
        return item;
      }));
    }, types);
    const cases = [[1280, '607', false], [1280, '100.1K', false], [720, '4.5K', false],
      [720, '100.1K', false], [640, '100.1K', true], [1280, '4.5K', false]] as const;
    const scenarios = types.flatMap(type => cases.flatMap(([width, count, focused]) =>
      [false, true].map(voted => ({ type, width, count, focused, voted }))));
    for (const scenario of scenarios) {
      const { width, focused, voted } = scenario;
      const layout = await page.evaluate(({ type, width, count, focused, voted }) => {
        const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
        const em = Math.max(width / 84.17, 10.6);
        right.style.cssText = 'width:' + (width - 3 * em) + 'px;font-size:' + em + 'px';
        const reactions = right.querySelector('.full-start-new__reactions')!;
        reactions.classList.toggle('focus', focused);
        const leader = reactions.querySelector('.reaction--' + type)!;
        reactions.prepend(leader.parentElement!);
        leader.classList.toggle('reaction--voted', voted);
        const counter = leader.querySelector('.reaction__count')!;
        counter.textContent = count;
        const text = document.createRange();
        text.selectNodeContents(counter);
        const first = right.querySelector('.lpr-detail-score')!.getBoundingClientRect();
        const controls = right.querySelector('.cardify__left')!.getBoundingClientRect();
        const panel = right.querySelector('.cardify__right')!.getBoundingClientRect();
        const boxes = [...right.querySelectorAll<HTMLElement>('.reaction__count, .lpr-detail-score, .full-start__pg, .full-start__status')]
          .filter(item => item.offsetWidth).map(item => item.getBoundingClientRect());
        return {
          background: getComputedStyle(focused ? leader : leader.querySelector('.reaction__icon')!).backgroundColor,
          visible: boxes.length,
          gap: (first.left - text.getBoundingClientRect().right) / em,
          wrapped: panel.top > controls.bottom,
          fits: boxes.every(b => b.left >= 0 && b.right <= right.getBoundingClientRect().right + 1),
          separate: boxes.every((b, i) => boxes.slice(0, i).every(a => a.right <= b.left || a.bottom <= b.top)),
        };
      }, scenario);
      const context = JSON.stringify({ ...scenario, layout });
      assert.equal(layout.visible, focused ? types.length + 2 : 6, context);
      assert.ok(layout.fits && layout.separate, context);
      if (!focused) assert.ok(Math.abs(layout.gap - 1.12) < .03, context);
      assert.equal(layout.wrapped, width <= 720, context);
      assert.equal(layout.background, voted ? 'rgba(255, 255, 255, 0.3)' : 'rgba(0, 0, 0, 0.3)', context);
    }
  } finally { await page.close(); }
});

for (const theme of ['default', 'Cardify'] as const) {
  test(theme + ' keeps the status with the age and fits short labels on the score line at 320px', async () => {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
    try {
      await page.setContent(fixture);
      await page.evaluate(theme => {
        document.body.style.cssText = 'margin:0;padding:0 1.5em;font-size:10.6px';
        const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
        if (theme === 'Cardify') {
          right.parentElement!.classList.add('cardify');
          right.innerHTML = '<div class="cardify__left"><div class="full-start-new__buttons" style="width:22em;height:3.6em">More</div></div><div class="cardify__right"></div>';
        }
        const panel = right.querySelector('.cardify__right') ?? right;
        for (const id of ['reactions', 'row']) panel.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
        const row = panel.querySelector<HTMLElement>('.full-start-new__rate-line')!;
        row.style.fontSize = '.9em';
        row.querySelector('.full-start__status')!.textContent = 'Now released';
      }, theme);
      await page.addScriptTag({ path: bundle });
      await page.evaluate(() => {
        document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
          data: { movie: { id: 1, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
      });
      await page.locator('.lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
      const states = await page.evaluate(async () => {
        const get = (s: string) => document.querySelector<HTMLElement>(s)!;
        const group = get('.full-start-new__reactions');
        const status = get('.full-start__status');
        const states = [];
        for (const label of ['Now released', 'Returning series in production', 'Now released']) {
          status.textContent = label;
          for (const phase of ['closed', 'open', 'disabled']) {
            group.classList.toggle('focus', phase === 'open');
            if (phase === 'disabled') group.remove();
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const area = get('.full-start-new__right').getBoundingClientRect();
            const boxes = [...document.querySelectorAll('.lpr-detail-score,.full-start__pg,.full-start__status')]
              .map(e => e.getBoundingClientRect()).filter(b => b.width > 0);
            const middle = boxes.map(b => b.top + b.height / 2);
            states.push({ label, phase, middle, fits: boxes.every(b => b.width > 0 && b.left >= area.left - .5 && b.right <= area.right + .5),
              clipped: status.scrollWidth > status.clientWidth + 1 });
          }
          get('.full-start-new__rate-line').before(group);
        }
        return states;
      });
      for (const state of states) {
        const context = JSON.stringify(state);
        assert.ok(state.fits && !state.clipped, context);
        const y = state.middle;
        assert.equal(y.length, theme === 'Cardify' && state.phase === 'open' ? 2 : 5, context);
        assert.ok(Math.abs(y[y.length - 2]! - y[y.length - 1]!) < 1, context);
        assert.ok(y.slice(0, state.label === 'Now released' ? 5 : 3).every(pos => Math.abs(pos - y[0]!) < 1), context);
      }
    } finally { await page.close(); }
  });
}

test('one reaction and two scores reserve the taller focus state on a narrow panel', async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      document.body.style.cssText = 'margin:0;font-size:10.6px';
      const header = document.querySelector('.full-start-new')!;
      header.classList.add('cardify');
      const right = header.firstElementChild!;
      right.innerHTML = '<div class="cardify__left"><div class="full-start-new__buttons" style="width:22em;height:3.6em">More</div></div><div class="cardify__right"></div>';
      const panel = right.lastElementChild!;
      for (const id of ['reactions', 'row']) panel.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
      panel.querySelector('.full-start-new__reactions')!.lastElementChild!.remove();
      panel.querySelector('.reaction__count')!.textContent = '1';
      panel.querySelector('.full-start__status')!.textContent = 'In production';
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
        data: { movie: { id: 1, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
    });
    await page.locator('.lpr-detail-score').nth(1).waitFor({ timeout: 1500 });
    const cases = await page.evaluate(async () => {
      const group = document.querySelector('.full-start-new__reactions')!;
      const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
      const results = [];
      for (let width = 270; width <= 350; width += 4) {
        right.style.width = width + 'px';
        group.querySelector('.reaction__count')!.textContent = '1';
        await Promise.resolve();
        const heights = [false, true, false].map(focus => {
          group.classList.toggle('focus', focus);
          return right.getBoundingClientRect().height;
        });
        results.push({ width, heights });
      }
      return results;
    });
    for (const entry of cases) assert.ok(Math.max(...entry.heights) - Math.min(...entry.heights) < .5, JSON.stringify(entry));
  } finally { await page.close(); }
});

test('Cardify keeps controls and title still when moving from More to all five reactions and back', async () => {
  const page = await browser.newPage();
  try {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent(fixture);
    await page.evaluate(() => {
      document.body.style.margin = '0';
      const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
      right.parentElement!.classList.add('cardify');
      right.innerHTML = `<div class="cardify__left">
        <div class="full-start-new__title" style="overflow:hidden;white-space:nowrap">A very long title that must keep its width across focus changes</div>
        <div class="full-start-new__buttons"><div class="button--options focus" style="width:22em;height:3.6em">More</div></div>
        </div><div class="cardify__right"></div>`;
      const panel = right.querySelector('.cardify__right')!;
      for (const id of ['reactions', 'row']) panel.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
      const group = panel.querySelector('.full-start-new__reactions')!;
      const template = group.firstElementChild!;
      group.replaceChildren(...['think', 'fire', 'nice', 'shit', 'bore'].map((type, i) => {
        const item = template.cloneNode(true) as HTMLElement;
        item.querySelector('.reaction')!.className = 'reaction reaction--' + type;
        item.querySelector('.reaction__count')!.textContent = String(607 - i * 70);
        return item;
      }));
      panel.querySelector('.full-start__status')!.textContent = 'In production';
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
        data: { movie: { id: 1, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
    });
    await page.locator('.lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
    const results = await page.evaluate(async () => {
      const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
      const find = (selector: string) => right.querySelector<HTMLElement>(selector)!;
      const group = find('.full-start-new__reactions');
      const more = find('.button--options');
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      async function sample(focused: boolean) {
        group.classList.toggle('focus', focused);
        more.classList.toggle('focus', !focused);
        await frame();
        const bounds = right.getBoundingClientRect();
        const button = more.getBoundingClientRect();
        const title = find('.full-start-new__title').getBoundingClientRect();
        const visible = (selector: string) => [...right.querySelectorAll<HTMLElement>(selector)].filter(e => e.offsetWidth);
        const boxes = visible('.button--options,.reaction,.lpr-detail-score,.full-start__pg,.full-start__status').map(e => e.getBoundingClientRect());
        const scores = visible('.lpr-detail-score');
        const age = find('.full-start__pg').getBoundingClientRect();
        const em = parseFloat(getComputedStyle(right).fontSize);
        const gap = (a: Element, b: Element) => (b.getBoundingClientRect().left - a.getBoundingClientRect().right) / em;
        return {
          anchor: [bounds.height, bounds.bottom - button.bottom, title.width, title.height].map(Math.round),
          stacked: group.getBoundingClientRect().top >= button.bottom,
          status: !!find('.full-start__status').offsetWidth,
          reactions: visible('.reaction').length,
          labels: scores.map(e => e.textContent),
          age: age.width > 0,
          scoreGap: focused ? 0 : gap(scores[0]!, scores[1]!),
          ageGap: focused ? 0 : gap(scores[2]!, find('.full-start__pg')),
          reactionGap: gap(visible('.reaction')[0]!, visible('.reaction')[1] ?? scores[0]!),
          safe: boxes.every((b, i) => b.left >= bounds.left - 1 && b.right <= bounds.right + 1 &&
            boxes.slice(0, i).every(a => a.right <= b.left || a.bottom <= b.top || a.left >= b.right || a.top >= b.bottom)),
        };
      }
      const errors: string[] = [];
      window.addEventListener('error', event => errors.push(event.message));
      const rows = [];
      for (const width of [1280, 960, 800, 768, 720, 640, 1920, 3840]) for (const scale of [1, .9, 1.05]) {
        const em = Math.max(width / 84.17 * scale, 10.6);
        right.style.cssText = 'width:' + (width - 3 * em) + 'px;font-size:' + em + 'px';
        // Finish the resize delivery and its layout frame before testing remote focus.
        await frame();
        rows.push({ width, scale, before: await sample(false), open: await sample(true), after: await sample(false) });
      }
      // Long counts fit individually, but all five need a second line even at the smallest gap.
      right.style.cssText = 'font-size:12px;width:66em';
      for (const counter of group.querySelectorAll('.reaction__count')) counter.textContent = '100.1K';
      await frame();
      const longCounts = [await sample(false), await sample(true), await sample(false)];
      group.remove();
      await frame();
      return { rows, longCounts, errors, withoutReactions: find('.full-start-new__title').offsetWidth, width: right.clientWidth };
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(results.errors, []);
    assert.equal(results.withoutReactions, results.width);
    const [closed, expanded, restored] = results.longCounts;
    assert.ok(closed!.stacked && expanded!.stacked && expanded!.safe, JSON.stringify(results.longCounts));
    assert.deepEqual(expanded!.labels, []);
    assert.deepEqual(expanded!.anchor, closed!.anchor);
    assert.deepEqual(restored, closed);
    const modes = new Set<string>();
    for (const result of results.rows) {
      const { before, open, after } = result;
      const context = JSON.stringify(result);
      assert.deepEqual(open.anchor, before.anchor, context);
      assert.deepEqual(after, before, context);
      assert.ok(before.status && before.reactions === 1 && open.reactions === 5, context);
      assert.ok(before.safe && before.age && before.ageGap > before.scoreGap && before.scoreGap > .3, context);
      assert.deepEqual(before.labels, ['7.4IMDB', '7.5KP', '7.6TMDB']);
      assert.deepEqual(open.labels, [], context);
      assert.ok(open.status && open.age && open.safe, context);
      modes.add(open.stacked ? 'stack' : open.reactionGap < .99 ? 'compact' : 'regular');
    }
    assert.deepEqual([...modes].sort(), ['compact', 'regular', 'stack']);
  } finally { await page.close(); }
});

test('a late status and a rebuilt Cardify panel preserve the reserved second line for a single reaction', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const header = document.querySelector('.full-start-new')!;
      header.classList.add('cardify');
      header.replaceChildren();
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(async () => {
      const header = document.querySelector('.full-start-new')!;
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: header,
        data: { movie: { id: 1, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
      await frame();
      header.innerHTML = `<div class="full-start-new__right" style="font-size:11px;width:57em">
        <div class="cardify__left"><div class="full-start-new__buttons"><div style="width:22em;height:3.6em">More</div></div></div>
        <div class="cardify__right"></div></div>`;
      const panel = header.querySelector('.cardify__right')!;
      for (const id of ['reactions', 'row']) panel.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
      panel.querySelector('.full-start-new__reactions')!.lastElementChild!.remove();
    });
    await page.locator('.lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
    const check = () => page.evaluate(async () => {
      const root = document.querySelector('.full-start-new__right')!;
      const group = root.querySelector('.full-start-new__reactions')!;
      const status = root.querySelector('.full-start__status')!;
      const positions = [];
      for (const focus of [false, true, false]) {
        group.classList.toggle('focus', focus);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        positions.push(Math.round(root.getBoundingClientRect().bottom - root.querySelector('.full-start-new__buttons')!.getBoundingClientRect().bottom));
      }
      return { positions, status: status.textContent };
    });
    await page.locator('.full-start__status').evaluate(el => { el.textContent = 'Returning series'; });
    const first = await check();
    assert.ok(first.positions[0]! > 0 && first.positions.every(x => x === first.positions[0]), JSON.stringify(first));
    await page.locator('.full-start-new__right').evaluate(el => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.removeAttribute('data-lpr-stack');
      copy.style.cssText = 'font-size:11px;width:57em';
      copy.querySelectorAll('.lpr-detail-score').forEach(node => node.remove());
      el.replaceWith(copy);
    });
    await page.locator('.lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
    assert.deepEqual(await check(), first);
    const detached = await page.locator('.full-start-new__right').elementHandle();
    await page.locator('.full-start-new').evaluate(el => el.remove());
    assert.equal(await detached.evaluate(node => node.hasAttribute('data-lpr-stack') || node.hasAttribute('data-lpr-probe') ||
      !!node.style.getPropertyValue('--lpr-height') || !!node.style.getPropertyValue('--lpr-tight')), false);
  } finally { await page.close(); }
});

test('Cardify keeps the entire rating panel inside a wide TV viewport at every Lampa scale', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      document.body.style.margin = '0';
      const header = document.querySelector<HTMLElement>('.full-start-new')!;
      header.classList.add('cardify');
      // Lampa leaves 4em for navigation and 2.5em for the scroll mask.
      header.style.paddingTop = '6.5em';
      const body = document.createElement('div');
      body.className = 'full-start-new__body';
      body.style.cssText = 'height:80vh;display:flex;align-items:flex-end';
      const right = header.firstElementChild!;
      header.append(body);
      body.append(right);
      right.innerHTML = '<div class="cardify__left"><div class="full-start-new__buttons">More</div></div><div class="cardify__right"></div>';
      for (const id of ['reactions', 'row']) right.lastElementChild!.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
        data: { movie: { id: 1, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
    });
    await page.locator('.lpr-detail-score').nth(2).waitFor({ state: 'attached', timeout: 1500 });
    for (const [width, height] of [[640, 360], [1366, 768], [1920, 1080], [2560, 1440], [3440, 1440],
      [3840, 2160], [3840, 1080], [5120, 1440]] as const) {
      await page.setViewportSize({ width, height });
      const positions = await page.evaluate(() => [.9, 1, 1.05].map(scale => {
        document.body.style.fontSize = Math.max(innerWidth / 84.17 * scale, 10.6) + 'px';
        return document.querySelector('.cardify__right')!.getBoundingClientRect().bottom;
      }));
      assert.ok(positions.every(bottom => bottom > 0 && bottom <= height), JSON.stringify({ width, height, positions }));
    }
  } finally { await page.close(); }
});

test('a hidden Cardify poster leaves the phone title below navigation', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  try {
    await page.setContent(fixture);
    await page.addStyleTag({ content: `
      body { margin:0; font-size:10.6px }
      .full-start-new { padding-top:6.5em }
      .full-start-new__right { margin-top:-20vh; padding:1.5em }
    ` });
    await page.evaluate(() => {
      const header = document.querySelector('.full-start-new')!;
      header.classList.add('cardify');
      header.innerHTML = `<div class="full-start-new__body"><div class="full-start-new__left hide"></div>
        <div class="full-start-new__right"><div class="cardify__left"><div class="full-start-new__title">Title</div>
        <div class="full-start-new__buttons">More</div></div><div class="cardify__right"></div></div></div>`;
      const panel = header.querySelector('.cardify__right')!;
      for (const id of ['reactions', 'row']) panel.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
        data: { movie: { id: 1, vote_average: 7.6, imdb_rating: 7.4, kp_rating: 7.5 } } } }));
    });
    await page.locator('.lpr-detail-score').nth(2).waitFor({ state: 'attached', timeout: 1500 });
    for (const [width, height] of [[320, 568], [360, 640], [390, 844], [412, 915], [480, 800]] as const) {
      await page.setViewportSize({ width, height });
      const top = await page.locator('.full-start-new__title').evaluate(el => el.getBoundingClientRect().top);
      assert.ok(top >= 4 * 10.6, JSON.stringify({ width, height, top }));
    }
    await page.locator('.full-start-new__left').evaluate(el => el.classList.remove('hide'));
    assert.ok(await page.locator('.full-start-new__right').evaluate(el => parseFloat(getComputedStyle(el).marginTop) < 0));
  } finally { await page.close(); }
});

test('Cardify restores current scores when a focused reaction group is removed or loses focus', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const header = document.querySelector('.full-start-new')!;
      header.classList.add('cardify');
      const right = header.firstElementChild!;
      right.innerHTML = '<div class="cardify__left"><div class="full-start-new__buttons">More</div></div><div class="cardify__right"></div>';
      for (const id of ['reactions', 'row']) right.lastElementChild!.append(document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true));
      right.querySelector('.full-start-new__reactions')!.classList.add('focus');
    });
    await page.addScriptTag({ path: bundle });
    const show = (imdb: number | null) => page.evaluate(imdb => {
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
        data: { movie: { id: 21, vote_average: 7.6, imdb_rating: imdb, kp_rating: null } } } }));
    }, imdb);
    const group = page.locator('.full-start-new__reactions');
    const scores = page.locator('.lpr-detail-score:visible');
    await show(null);
    await page.locator('.lpr-detail-score').waitFor({ state: 'attached', timeout: 1500 });
    assert.equal(await scores.count(), 0);
    await show(7.4);
    await page.locator('.lpr-detail-score').nth(1).waitFor({ state: 'attached', timeout: 1500 });
    assert.equal(await scores.count(), 0);
    await group.evaluate(el => el.classList.remove('focus'));
    assert.deepEqual(await scores.allTextContents(), ['7.4IMDB', '7.6TMDB']);
    await group.evaluate(el => el.classList.add('focus'));
    assert.equal(await scores.count(), 0);
    await group.evaluate(el => el.replaceChildren());
    assert.deepEqual(await scores.allTextContents(), ['7.4IMDB', '7.6TMDB']);
    await group.evaluate(el => el.remove());
    assert.deepEqual(await scores.allTextContents(), ['7.4IMDB', '7.6TMDB']);
  } finally { await page.close(); }
});

test('Cardify reserves no space for disabled reactions and keeps the scores beside the controls', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
      right.parentElement!.classList.add('cardify');
      right.innerHTML = '<div class="cardify__left"><div style="width:23em;height:3.6em">Watch</div></div><div class="cardify__right"></div>';
      right.querySelector('.cardify__right')!.append(document.querySelector<HTMLTemplateElement>('#row')!.content.cloneNode(true));
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: document.querySelector('.activity'),
        data: { movie: { id: 1, vote_average: 8, imdb_rating: 7.5, kp_rating: 7.8 } } } }));
    });
    await page.locator('.lpr-detail-score').nth(2).waitFor({ timeout: 1500 });
    const layout = await page.evaluate(() => {
      const right = document.querySelector<HTMLElement>('.full-start-new__right')!;
      const panel = right.querySelector('.cardify__right')!;
      const controls = right.querySelector('.cardify__left > div')!;
      const row = panel.querySelector('.full-start-new__rate-line')!;
      const first = row.querySelector('.lpr-detail-score')!;
      // Allow just enough room for both visible groups. A phantom margin would wrap the panel.
      right.style.width = controls.getBoundingClientRect().width + row.getBoundingClientRect().width + 1 + 'px';
      const onOneLine = () => panel.getBoundingClientRect().top < controls.getBoundingClientRect().bottom;
      const disabled = onOneLine();
      const center = (element: Element) => {
        const box = element.getBoundingClientRect();
        return box.top + box.height / 2;
      };
      const offset = center(first) - center(controls);
      panel.prepend(document.querySelector<HTMLTemplateElement>('#reactions')!.content.cloneNode(true));
      const enabled = onOneLine();
      panel.querySelector('.full-start-new__reactions')!.remove();
      return { disabled, enabled, disabledAgain: onOneLine(), offset,
        gap: first.getBoundingClientRect().left - panel.getBoundingClientRect().left };
    });
    assert.deepEqual(layout, { disabled: true, enabled: false, disabledAgain: true, gap: 0, offset: 0 });
    assert.deepEqual(await page.locator('.lpr-detail-score').allTextContents(), ['7.5IMDB', '7.8KP', '8.0TMDB']);
  } finally { await page.close(); }
});

test('poster ratings stay at the top and the history icon moves below them only while rated', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { card_data: { id: 1, imdb_rating: 7.6, kp_rating: 7.7 } });
      card.className = 'card';
      // Lampa 3.5.3 centers a row of 1.8em icons at 0.9em from the poster top.
      card.innerHTML = `<div class="card__view" style="position:relative;width:12.75em;height:19em">
        <div class="card__icons" style="position:absolute;top:.9em;left:0;right:0;display:flex;justify-content:center">
          <div class="card__icons-inner"><div class="card__icon icon--history" style="width:1.8em;height:1.8em"></div></div>
        </div></div>`;
      document.querySelector('.activity')!.append(card);
    });
    await page.addScriptTag({ path: bundle });
    const badge = page.locator('.lampa-poster-ratings');
    await badge.waitFor({ timeout: 1500 });
    const icon = await page.locator('.icon--history').elementHandle();
    const lowered = await icon.boundingBox();
    const top = await badge.boundingBox();
    const view = await page.locator('.card__view').boundingBox();
    assert.ok(top && view && lowered && top.y + top.height < lowered.y, 'Ratings must sit above the history icon');
    assert.ok(top.y >= view.y && top.y - view.y < 10);
    await icon.evaluate(el => el.remove());
    assert.deepEqual(await badge.boundingBox(), top);
    await page.locator('.card__icons-inner').evaluate((row, el) => row.append(el), icon);
    assert.deepEqual(await badge.boundingBox(), top);
    assert.deepEqual(await icon.boundingBox(), lowered);
    await page.locator('.card').evaluate(card => {
      Object.assign(card, { card_data: { id: 2 } });
      card.dispatchEvent(new Event('update'));
    });
    await badge.waitFor({ state: 'detached', timeout: 1500 });
    const restored = await icon.boundingBox();
    assert.ok(restored && Math.abs(restored.y - view.y - 18) < 1, 'Restore the host offset on unrated posters');
  } finally { await page.close(); }
});

test('TV labels stay level across unrated, partially rated and fully rated posters', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('.activity')!;
      row.style.display = 'flex';
      const cases = [{}, { vote_average: 8.2 }, { imdb_rating: 7.6, kp_rating: 7.7, vote_average: 7.8 },
        { imdb_rating: 10, kp_rating: 10, vote_average: 10 }];
      for (const [index, scores] of cases.entries()) {
        const card = Object.assign(document.createElement('div'), { card_data: { id: index + 1, media_type: 'tv', ...scores } });
        card.className = 'card card--tv';
        card.innerHTML = `<div class="card__view" style="position:relative;width:12.75em;height:19em">
          <div class="card__type" style="position:absolute;top:1.4em;font-size:.8em">TV</div></div>`;
        row.append(card);
      }
    });
    await page.addScriptTag({ path: bundle });
    await page.locator('.lampa-poster-ratings').nth(2).waitFor({ timeout: 1500 });
    for (const width of ['12.75em', '12.5em', '9em', '8em']) {
      const offsets = await page.evaluate(width => {
        const views = [...document.querySelectorAll<HTMLElement>('.card__view')];
        for (const view of views) view.style.width = width;
        return views.map(view => {
          const label = view.querySelector('.card__type')!.getBoundingClientRect();
          const badge = view.querySelector('.lampa-poster-ratings')?.getBoundingClientRect();
          return { top: label.top - view.getBoundingClientRect().top, overlaps: !!badge && badge.bottom >= label.top };
        });
      }, width);
      assert.equal(new Set(offsets.map(item => item.top)).size, 1, JSON.stringify(offsets));
      assert.ok(offsets.every(item => !item.overlaps), width + ' ' + JSON.stringify(offsets));
    }
  } finally { await page.close(); }
});

test('one, two and three ratings stay centered at the same height as the poster changes', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id: 1, vote_average: 7.5 } });
      card.innerHTML = '<div class="card__view" style="position:relative;width:12.75em;height:19em"></div>';
      document.querySelector('.activity')!.append(card);
    });
    await page.addScriptTag({ path: bundle });
    const badge = page.locator('.lampa-poster-ratings');
    await badge.waitFor({ timeout: 1500 });
    const top = (await badge.boundingBox())!.y;
    for (const [id, width] of [[1, 13], [2, 13], [3, 13], [3, 9]] as const) {
      await page.locator('.card').evaluate((card, { id, width }) => {
        Object.assign(card, { card_data: { id, vote_average: 7.5, kp_rating: id > 1 ? 7 : null, imdb_rating: id > 2 ? 8 : null } });
        card.querySelector<HTMLElement>('.card__view')!.style.width = width + 'em';
        card.dispatchEvent(new Event('update'));
      }, { id, width });
      assert.equal(await badge.locator('span').count(), id);
      const poster = await page.locator('.card__view').boundingBox();
      const rect = await badge.boundingBox();
      assert.ok(rect && poster && rect.y === top && rect.width <= poster.width);
      assert.ok(Math.abs(rect.x + rect.width / 2 - poster.x - poster.width / 2) < 1, 'Badge must be centered');
    }
  } finally { await page.close(); }
});

test('a poster badge matches the native vote typography, translucent background and rounded ends', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { card_data: { id: 1, vote_average: 8.2 } });
      card.className = 'card';
      card.innerHTML = `<div class="card__view" style="position:relative;width:12.75em;height:19em">
        <div class="card__vote" style="font-size:1.3em;font-weight:700;line-height:1;background:rgba(0,0,0,.5);
          border-radius:1em;padding:.2em .5em">8.2</div></div>`;
      document.querySelector('.activity')!.append(card);
    });
    await page.addScriptTag({ path: bundle });
    await page.locator('.lampa-poster-ratings').waitFor({ timeout: 1500 });
    const [native, badge] = await page.evaluate(() => ['.card__vote', '.lampa-poster-ratings'].map(selector => {
      const s = getComputedStyle(document.querySelector(selector)!);
      const em = (px: string) => Math.round(100 * parseFloat(px) / parseFloat(s.fontSize));
      return [s.backgroundColor, s.fontFamily, s.fontWeight, em(s.lineHeight), em(s.borderRadius), em(s.paddingTop), em(s.paddingRight)];
    }));
    assert.deepEqual(badge, native);
  } finally { await page.close(); }
});

test('one poster badge includes the current TMDB vote, even when it is the only rating', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), {
        card_data: { id: 1, source: 'cub', imdb_rating: 7.5, kp_rating: 7.8, vote_average: 8.23 },
      });
      card.className = 'card';
      card.innerHTML = `<div class="card__view" style="position:relative;width:12.75em;height:19em">
        <div class="card__type" style="position:absolute;left:-.8em;top:1.4em;font-size:.8em;padding:.4em">TV</div>
        <div class="card__vote">8.2</div></div>`;
      document.querySelector('.activity')!.append(card);
    });
    await page.addScriptTag({ path: bundle });
    const badge = page.locator('.lampa-poster-ratings');
    const vote = page.locator('.card__vote');
    await badge.waitFor({ timeout: 1500 });
    assert.deepEqual(await badge.allTextContents(), ['IMDb 7.5 · KP 7.8 · TMDB 8.2']);
    assert.equal(await vote.isVisible(), false);
    const tag = await page.locator('.card__type').boundingBox();
    const box = await badge.boundingBox();
    assert.ok(tag && box && box.y + box.height < tag.y, 'The TV label must sit below the rating badge');
    const poster = page.locator('.card__view');
    await poster.evaluate(el => { el.style.width = '9em'; });
    const narrow = await poster.boundingBox();
    const wrapped = await badge.boundingBox();
    assert.ok(narrow && wrapped && wrapped.x >= narrow.x && wrapped.x + wrapped.width <= narrow.x + narrow.width,
      'Three scores overflow a narrow poster');
    assert.ok(wrapped.height > box.height);
    const shifted = await page.locator('.card__type').boundingBox();
    assert.ok(shifted && wrapped.y + wrapped.height < shifted.y, 'The TV label must follow wrapped ratings');
    assert.ok(Math.abs((shifted.y - tag.y) - (wrapped.height - box.height)) < 1);

    const change = async (data: object, text: string) => {
      await page.locator('.card').evaluate((card, { data, text }) => {
        Object.assign(card, { card_data: data });
        card.querySelector('.card__vote')!.textContent = text;
        card.dispatchEvent(new Event('update'));
      }, { data, text });
    };
    await change({ id: 1, source: 'cub', imdb_rating: 7.5, kp_rating: 7.8, vote_average: '8.6' }, '8.6');
    assert.deepEqual(await badge.allTextContents(), ['IMDb 7.5 · KP 7.8 · TMDB 8.6']);
    await change({ id: 2, source: 'tmdb', vote_average: 6 }, '6.0');
    assert.deepEqual(await badge.allTextContents(), ['TMDB 6.0']);
    assert.equal(await vote.isVisible(), false);
    await vote.evaluate(el => {
      const count = el.cloneNode(false);
      count.textContent = '14.6K';
      el.replaceWith(count);
    });
    assert.equal(await vote.isVisible(), true, 'An inserted reaction count must stay visible');
    await vote.evaluate(el => { el.textContent = '6.0'; });
    assert.equal(await vote.isVisible(), false, 'A restored native vote must not duplicate the badge');
    await change({ id: 3, source: 'cub', vote_average: 0, kp_rating: 8 }, '14.6K');
    assert.deepEqual(await badge.allTextContents(), ['KP 8.0']);
    assert.equal(await vote.isVisible(), true);
    await change({ id: 4, source: 'other', vote_average: 9 }, '9.0');
    assert.equal(await badge.count(), 0);
    assert.equal(await vote.isVisible(), true);
  } finally { await page.close(); }
});

test('a visible recycled poster renders its current movie after its view is replaced', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { card_data: { id: 1, imdb_rating: 8.6 } });
      card.className = 'card';
      card.innerHTML = '<div class="card__view" style="height:100px"></div>';
      document.querySelector('.activity')!.append(card);
    });
    await page.addScriptTag({ path: bundle });
    const badge = page.locator('.card__view > .lampa-poster-ratings');
    await badge.filter({ hasText: 'IMDb 8.6' }).waitFor({ timeout: 1500 });
    await page.evaluate(() => {
      const card = document.querySelector('.card')!;
      Object.assign(card, { card_data: { id: 2, kp_rating: 7.9 } });
      const view = card.querySelector('.card__view')!;
      view.replaceWith(view.cloneNode(false));
    });
    await badge.filter({ hasText: 'KP 7.9' }).waitFor({ timeout: 1500 });
    assert.deepEqual(await badge.allTextContents(), ['KP 7.9']);
  } finally { await page.close(); }
});

test('the settings action reports a persistent cache reset failure', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      Object.defineProperty(window, 'indexedDB', { value: undefined });
    });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => document.dispatchEvent(new Event('clear-cache')));
    await page.getByText('Could not clear cached ratings.', { exact: true }).waitFor({ timeout: 1500 });
  } finally { await page.close(); }
});

test('a poster restores its badge when Lampa redraws the contents of the same view', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.evaluate(() => {
      const card = Object.assign(document.createElement('div'), { card_data: { id: 42, imdb_rating: 8.2 } });
      card.className = 'card';
      card.innerHTML = '<div class="card__view" style="height:60px"><span class="card__vote">7</span></div>';
      document.querySelector('.activity')!.append(card);
    });
    await page.addScriptTag({ path: bundle });
    const badge = page.getByText('IMDb 8.2', { exact: true });
    await badge.waitFor({ timeout: 1500 });
    for (const emitUpdate of [true, false]) {
      await page.locator('.card__view').evaluate((view, emit) => {
        view.replaceChildren(view.querySelector('.card__vote')!.cloneNode(true));
        if (emit) view.closest('.card')!.dispatchEvent(new Event('update'));
      }, emitUpdate);
      await badge.waitFor({ timeout: 1500 });
      assert.equal(await badge.count(), 1);
      assert.equal(await page.locator('.card__vote').isVisible(), false);
    }
  } finally { await page.close(); }
});

test('malformed host events are ignored and valid later events still render', async () => {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setContent(fixture);
    await page.evaluate(() => { Object.assign(window, { appready: false }); });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      const emit = (name: string, detail: unknown) => document.dispatchEvent(new CustomEvent(name, { detail }));
      for (const value of [null, 7, {}, { type: 123 }]) emit('app', value);
      emit('app', { type: 'ready' });
      for (const value of [null, 'bad', {}, { type: 'complite', data: null },
        { type: 'complite', data: { movie: {} }, body: [42] }]) {
        emit('activity', value);
        emit('full', value);
      }
      const row = document.querySelector<HTMLTemplateElement>('#row')!;
      document.querySelector('.full-start-new__right')!.append(row.content.cloneNode(true));
      emit('activity', { type: 'start' });
      emit('full', { type: 'complite', data: { movie: { id: 42, imdb_rating: 8 } }, body: [document.querySelector('.activity')] });
    });
    await page.locator('.lpr-detail-score').waitFor({ timeout: 1500 });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('ratings follow late certification metadata in the same detail row', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      const row = document.createElement('div');
      row.className = 'full-start-new__rate-line';
      row.style.minHeight = '2em';
      document.querySelector('.full-start-new__right')!.append(row);
      document.dispatchEvent(new CustomEvent('full', {
        detail: { type: 'complite', body: document.querySelector('.activity'), data: { movie: { imdb_rating: 8, kp_rating: 7 } } },
      }));
    });
    const row = page.locator('.full-start-new__rate-line');
    await row.locator('.lpr-detail-score').first().waitFor({ timeout: 1500 });
    await row.evaluate(element => {
      const age = document.createElement('div');
      age.className = 'full-start__pg';
      age.textContent = '16+';
      element.prepend(age);
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await row.locator(':scope > *').allTextContents(), ['8.0IMDB', '7.0KP', '16+']);
  } finally { await page.close(); }
});

test('wrapped setting names keep CUB with its preposition and single lines keep the native gaps', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(fixture);
    await page.addStyleTag({ content: `
      .settings-param { line-height:1; padding:1.5em 2em; width:25.45em }
      .settings-param__name { font-size:1.3em; margin-bottom:.4em }
      .settings-param__value { font-size:1.1em }
      .settings-param__descr { line-height:1.4 }
    ` });
    await page.evaluate(() => {
      const host = window.Lampa!;
      host.Storage.field = key => key === 'language' ? 'ru' : true;
      host.SettingsApi.addParam = ({ param, field }) => {
        const row = document.createElement('div');
        row.className = 'settings-param';
        row.dataset.name = param.name;
        row.innerHTML = '<div class="settings-param__name"></div><div class="settings-param__value">Yes</div>';
        row.firstElementChild!.textContent = field.name;
        document.body.append(row);
      };
      host.SettingsApi.addParam({ component: 'host', param: { name: 'card_quality', type: 'trigger' },
        field: { name: 'Quality marks' }, onChange() {} });
    });
    await page.addScriptTag({ path: bundle });
    const data = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('[data-name="poster_ratings_enrich"]')!;
      const native = document.querySelector<HTMLElement>('[data-name="card_quality"]')!;
      const name = row.firstElementChild!;
      const top = (element: Element) => element.getBoundingClientRect().top;
      const valueTop = (element: Element) => top(element.lastElementChild!) - top(element);
      const single = [row.offsetHeight, valueTop(row)];
      const reference = [native.offsetHeight, valueTop(native)];
      const label = name.firstChild!;
      const line = (offset: number) => {
        const range = document.createRange();
        range.setStart(label, offset);
        range.setEnd(label, offset + 1);
        return range.getBoundingClientRect().top;
      };
      // A fixed em width can fit the entire label on Android. Constrain the
      // row using the actual glyphs so both engines exercise a real wrap.
      const full = document.createRange();
      full.selectNodeContents(label);
      row.style.width = Math.floor(full.getBoundingClientRect().width * .84) + 'px';
      const cub = label.textContent!.indexOf('CUB');
      const fontSize = parseFloat(getComputedStyle(name).fontSize);
      const description = document.createElement('div');
      description.className = 'settings-param__descr';
      name.append(description);
      return { single, reference, cub, sameLine: line(cub) === line(cub - 2),
        actual: (line(cub) - line(0)) / fontSize,
        expected: parseFloat(getComputedStyle(description).lineHeight) / fontSize,
        nativeHeight: getComputedStyle(native.firstElementChild!).lineHeight };
    });
    assert.ok(data.cub > 2);
    assert.ok(Math.abs(data.actual - data.expected) < .02, JSON.stringify(data));
    assert.ok(data.sameLine);
    assert.equal(data.nativeHeight, '26px');
    assert.equal(data.single[0], data.reference[0]);
    assert.ok(Math.abs(data.single[1]! - data.reference[1]!) < 0.1);
  } finally { await page.close(); }
});

test('quality and episode marks toggle independently without covering scores on focused posters and wide cards', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.setContent(fixture);
    await page.addStyleTag({ content: `
      .card__view { position:relative; width:13em; height:19.5em }
      .card--wide .card__view { width:34.3em; height:19.2em }
      .card__quality { position:absolute; left:-.8em; bottom:3em; font-size:.8em }
      .card__type { position:absolute; left:-.8em; top:1.4em; font-size:.8em; padding:.4em }
      .card-watched { position:absolute; inset:auto 1em 3em; display:none; height:3.2em }
      .card.focus .card-watched { display:block }
      .card--wide .card-watched { inset:1em 62% auto 1.4em }
    ` });
    await page.addScriptTag({ path: bundle });
    for (const wide of [false, true]) for (const tv of [false, true]) {
      await page.evaluate(({ wide, tv }) => {
        const card = Object.assign(document.createElement('div'), {
          className: 'card focus' + (wide ? ' card--wide' : ''),
          card_data: { media_type: tv ? 'tv' : 'movie', vote_average: 8.3, imdb_rating: 8.1, kp_rating: 8.2 },
        });
        card.innerHTML = '<div class="card__view">' + (tv ? '<div class="card__type">TV</div>' : '') + '</div>';
        document.querySelector('.activity')!.replaceChildren(card);
      }, { wide, tv });
      const badge = page.locator('.lampa-poster-ratings');
      await badge.waitFor({ timeout: 1500 });
      const original = await badge.boundingBox();
      for (const quality of [true, false]) for (const episodes of [true, false]) {
        const result = await page.locator('.card__view').evaluate((view, flags) => {
          view.querySelectorAll('.card__quality, .card-watched').forEach(mark => mark.remove());
          if (flags.quality && !flags.tv) view.insertAdjacentHTML('beforeend', '<div class="card__quality">4K</div>');
          if (flags.episodes) view.insertAdjacentHTML('afterbegin', '<div class="card-watched">Episode 1</div>');
          view.parentElement!.dispatchEvent(new Event('update'));
          const scores = view.querySelector('.lampa-poster-ratings')!.getBoundingClientRect();
          return [...view.querySelectorAll('.card__quality, .card-watched, .card__type')].map(mark => {
            const box = mark.getBoundingClientRect();
            return { name: mark.className, clear: box.height > 0 && box.top > scores.bottom };
          });
        }, { quality, episodes, tv });
        assert.equal(result.length, Number(episodes) + Number(tv || quality));
        assert.ok(result.every(mark => mark.clear), JSON.stringify({ wide, tv, quality, episodes, result }));
        assert.deepEqual(await badge.boundingBox(), original);
        assert.equal(await badge.textContent(), 'IMDb 8.1 · KP 8.2 · TMDB 8.3');
      }
    }
    await page.locator('.card').evaluate(card => {
      Object.assign(card, { card_data: {} });
      card.querySelector('.card__view')!.insertAdjacentHTML('afterbegin', '<div class="card-watched">Episode 1</div>');
      card.dispatchEvent(new Event('update'));
    });
    await page.locator('.lampa-poster-ratings').waitFor({ state: 'detached', timeout: 1500 });
    assert.equal(await page.locator('.card-watched').evaluate(el => getComputedStyle(el).top), '20px');
  } finally { await page.close(); }
});

for (const theme of ['default', 'Cardify']) {
  test(theme + ' recovers the open detail when the plugin loads after the full event', async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(fixture);
      await page.evaluate(theme => {
        const area = document.querySelector('.activity')!;
        const body = document.createElement('div');
        body.className = 'activity__body';
        body.appendChild(area.firstElementChild!);
        area.appendChild(body);
        const header = body.querySelector('.full-start-new')!;
        if (theme === 'Cardify') header.classList.add('cardify');
        const row = document.querySelector<HTMLTemplateElement>('#row')!.content.cloneNode(true);
        header.querySelector('.full-start-new__right')!.appendChild(row);
        const card = { id: 76331, name: 'Title', vote_average: 8.3, imdb_rating: 8.8, kp_rating: 8.1 };
        Object.assign(window.Lampa!, { Activity: { active: () => ({ component: 'full', activity: { body }, card }) } });
        document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body, data: { movie: card } } }));
      }, theme);
      await page.addScriptTag({ path: bundle });
      const scores = page.locator('.lpr-detail-score');
      await scores.nth(2).waitFor({ timeout: 1200 });
      assert.deepEqual(await scores.allTextContents(), ['8.8IMDB', '8.1KP', '8.3TMDB']);
    } finally { await page.close(); }
  });
}
