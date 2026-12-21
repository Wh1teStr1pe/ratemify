import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { presentDetailRatings } from '../../../src/presentation/lampa/presenters/detail_ratings_presenter';
import { drawFeedRatings } from '../../../src/presentation/lampa/views/feed_ratings_view';
import { drawBadge } from '../../../src/presentation/lampa/views/badge_view';
import { drawDetailRatings } from '../../../src/presentation/lampa/views/detail_ratings_view';
import { installStyles } from '../../../src/presentation/lampa/views/styles';
import { ownedSelector } from '../../../src/presentation/lampa/views/plugin_markers';

const scores = presentDetailRatings({ imdb: '7.5', kp: '7.8' }, '8.2');

test('labels fit exactly at the boundary, protect reaction counts and ignore nested votes', async () => {
  const page = new Window(), view = page.document.body as unknown as HTMLElement;
  try {
    const draw = (...labels: string[]) => drawBadge(view, { labels });
    draw();
    view.innerHTML = '<div><span class="card__vote">12K</span></div>';
    draw('IMDb 7.5', 'KP 7.8', 'TMDB 8.2');
    const badge = view.querySelector('.lampa-poster-ratings')!;
    assert.equal(badge.textContent, 'IMDb 7.5 · KP 7.8 · TMDB 8.2');
    assert.equal(badge.children.length, 3);
    assert.equal(badge.classList.contains('lpr-compact'), false);
    assert.equal(view.classList.contains('lpr-has-count'), false);
    const vote = view.appendChild(view.ownerDocument.createElement('span'));
    vote.className = 'card__vote';
    for (const text of ['', ' 7 ', '7.85', '7,3', '10', '10.00', '10,0', '14.6K', '17', '10.1', 'K8', '1K2']) {
      vote.textContent = text;
      draw('IMDb 10.0', 'KP 7.8', 'TMDB 8.2');
      assert.ok(badge.classList.contains('lpr-compact'));
      assert.equal(view.classList.contains('lpr-has-count'), ['14.6K', '17', '10.1', 'K8', '1K2'].includes(text), text);
    }
    draw();
    assert.equal(view.classList.contains('lpr-has-count'), false);
    assert.equal(view.querySelector(ownedSelector), null);
  } finally { await page.happyDOM.close(); }
});

test('feed redraw preserves native nodes, updates metadata once and restores the fallback', async () => {
  const page = new Window(), body = page.document.body as unknown as HTMLElement;
  try {
    body.innerHTML = '<header><div><span class="feed-item__label"></span><b class="lpr-feed-row"></b></div></header>' +
      '<aside>country</aside><div class="feed-item__info">2026 / KP 7</div>';
    const header = body.querySelector('header')!, info = body.querySelector<HTMLElement>('.feed-item__info')!;
    const draw = (text: string) => drawFeedRatings(header, info, text, scores);
    drawFeedRatings(header, null, '', []);
    draw('2026');
    const group = header.querySelector(':scope > .lpr-feed-row')!;
    const label = header.appendChild(body.ownerDocument.createElement('div'));
    label.className = 'feed-item__label';
    header.insertBefore(body.ownerDocument.createElement('span'), label);
    const metadata = info.previousElementSibling!;
    assert.equal(metadata.className, 'lpr-feed-metadata');
    assert.equal(metadata.textContent, '2026');
    draw('2025');
    assert.ok(group.nextElementSibling === label && info.previousElementSibling === metadata);
    assert.equal(metadata.textContent, '2025');
    assert.equal(info.textContent, '2026 / KP 7');
    assert.deepEqual([...group.children].map(node => [node.getAttribute('data-lpr-source'), node.textContent]),
      [['imdb', '7.5IMDB'], ['kp', '7.8KP'], ['tmdb', '8.2TMDB']]);
    assert.equal(group.querySelectorAll('.lpr-feed-score.full-start__rate').length, 3);
    group.classList.add('host-focus');
    const nodes = [...group.children];
    group.appendChild(nodes[0]!);
    draw('2025');
    assert.ok(group.classList.contains('host-focus'));
    assert.ok(nodes.every((node, i) => node === group.children[i]));
    const observer = new page.MutationObserver(() => {});
    observer.observe(page.document.body, { childList: true, subtree: true });
    draw('2025');
    assert.equal(observer.takeRecords().length, 0);
    observer.disconnect();
    draw(info.textContent!);
    assert.equal(metadata.isConnected, false);
    draw('2024');
    drawFeedRatings(header, info, '2024', []);
    assert.equal(group.isConnected, false);
    assert.equal(info.previousElementSibling?.tagName, 'ASIDE');
    assert.equal(header.querySelector('b')?.className, 'lpr-feed-row');
    info.previousElementSibling!.remove();
    info.previousElementSibling!.remove();
    drawFeedRatings(header, info, '', []);
    draw('2025');
    assert.equal(info.previousElementSibling?.textContent, '2025');
  } finally { await page.happyDOM.close(); }
});

test('detail ratings precede the direct status and never enter a nested age group', async () => {
  const page = new Window(), row = page.document.body as unknown as HTMLElement;
  try {
    row.innerHTML = '<div><i class="full-start__pg"></i></div><b class="full-start__status">New</b>';
    drawDetailRatings(row, scores);
    assert.equal(row.lastElementChild?.previousElementSibling?.textContent, '8.2TMDB');
    for (const name of ['lpr-detail-score', 'lpr-feed-row', 'lpr-feed-score', 'lpr-feed-metadata', 'lampa-poster-ratings']) {
      const probe = row.ownerDocument.createElement('span');
      probe.className = name;
      assert.ok(probe.matches(ownedSelector), name);
    }
  } finally { await page.happyDOM.close(); }
});

test('the installed stylesheet scopes host overrides to the relevant layout and reaction state', async () => {
  const page = new Window();
  try {
    installStyles(page.document as unknown as Document);
    const css = page.document.head.textContent;
    const controls = '.cardify .full-start-new__right:has(> .cardify__right > .lpr-detail-active)';
    const group = ' > .cardify__right > .full-start-new__reactions';
    for (const selector of [
      '.has-poster-ratings > .card__icons, .card--wide .has-poster-ratings > .card-watched, .card .card__view > .card__type',
      '.lpr-torrent-active .explorer-card__head-rate', '.lpr-detail-score > div:last-child',
      controls + ':not([data-lpr-probe])' + group + ':not(.focus)',
      controls + '[data-lpr-probe="closed"]' + group + ') .reaction .reaction__count',
      '.lpr-feed-metadata + .feed-item__info', '.settings-param[data-name^="poster_ratings_"] > .settings-param__name',
    ]) assert.ok(css.includes(selector), selector);
  } finally { await page.happyDOM.close(); }
});

test('an empty poster redraw performs no native class writes', async () => {
  const page = new Window(), view = page.document.body as unknown as HTMLElement;
  try {
    view.className = 'card__view';
    const writes: string[] = [];
    const original = view.classList.remove.bind(view.classList);
    view.classList.remove = (...names) => { writes.push(...names); original(...names); };
    drawBadge(view, { labels: [] });
    assert.deepEqual(writes, []);
  } finally { await page.happyDOM.close(); }
});

import { createRatingTargets } from '../../../src/presentation/lampa/controllers/rating_targets';

test('a torrent target gets detail priority and never borrows a title from a different activity', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  const g = globalThis as Record<string, unknown>, saved = g.HTMLElement;
  g.HTMLElement = page.HTMLElement;
  try {
    document.body.innerHTML = '<div class="activity__body"><div class="explorer-card__head"><div class="explorer-card__head-rate">7</div></div></div>';
    const header = document.querySelector<HTMLElement>('.explorer-card__head')!;
    const activity = { body: header.parentElement };
    const movie = { id: 1, vote_average: 7 };
    let current: unknown = { component: 'torrents', activity, movie };
    const { read: target } = createRatingTargets(new WeakMap(), () => assert.fail('unexpected feed'), () => false,
      { Activity: { active: () => current } });
    assert.equal(target(header)?.priority?.(), 'detail');
    assert.equal(target(header)?.input?.catalogId, 1);
    target(header)!.show({ imdb: null, kp: null }, null);
    assert.ok(!header.classList.contains('lpr-torrent-active'));
    target(header)!.show({ imdb: '9.0', kp: '8.0' }, '7.0');
    assert.ok(header.classList.contains('lpr-torrent-active'));
    const original = header.querySelector('.lpr-torrent-row')!;
    original.classList.add('host-highlight');
    target(header)!.show({ imdb: '9.0', kp: '8.0' }, '7.0');
    assert.ok(original === header.querySelector('.lpr-torrent-row'));
    assert.ok(original.classList.contains('host-highlight'));
    assert.equal(header.querySelectorAll('.lpr-torrent-row').length, 1);
    assert.deepEqual([...header.querySelectorAll('.full-start__rate')].map(e => e.textContent), ['9.0IMDB', '8.0KP', '7.0TMDB']);
    for (const bad of [null, 1, {}, { component: 'other', activity, movie }, { component: 'torrents', activity: { body: document.body }, movie },
      ...[null, 1, {}, { body: null }].map(activity => ({ component: 'torrents', activity, movie })),
      { component: 'torrents', activity, card: 'invalid' }]) {
      current = bad;
      assert.equal(target(header)?.input, null);
    }
    target(header)!.show({ imdb: null, kp: null }, null);
    assert.equal(header.querySelector('.lpr-torrent-row'), null);
    assert.ok(!header.classList.contains('lpr-torrent-active'));
    assert.equal(header.textContent, '7');
  } finally { g.HTMLElement = saved; await page.happyDOM.close(); }
});
