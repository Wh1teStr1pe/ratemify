import { readCard } from '../../../src/presentation/lampa/host/read_card';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { readFeedResponse } from '../../../src/presentation/lampa/host/feed_index';
import { createFeedSnapshots } from '../../../src/presentation/lampa/host/feed_snapshots';
import { followCatalogRows } from '../../../src/presentation/lampa/host/catalog_rows';
import { createCatalogWindow } from '../../../src/presentation/lampa/host/catalog_window';
import { createListPreload } from '../../../src/presentation/lampa/controllers/list_preload';
import { whenLampaReady } from '../../../src/presentation/lampa/host/lampa_ready';
import { observeCards } from '../../../src/presentation/lampa/host/observe_cards';
import type { LampaHost } from '../../../src/presentation/lampa/host/lampa_host';

const entry = { card_id: 1, card_type: 'movie', data: { poster_path: '/a.jpg' } };
const event = (result: unknown[]) => ({ params: { url: '/api/feed/all' }, data: { result } });
function events() {
  let send: (value: unknown) => void = () => {};
  const host: Pick<LampaHost, 'Listener'> = { Listener: { follow(_event, listener) { send = listener; } } };
  return { host, emit: (value: unknown) => send(value) };
}

test('invalid entries are discarded while duplicate artwork can add a missing vote', () => {
  for (const bad of [null, 1, {}, { params: {} }]) assert.equal(readFeedResponse(bad), null);
  const items = readFeedResponse(event([{ ...entry, card_type: 'person' }, entry, entry,
    { ...entry, data: { ...entry.data, vote_average: 7 } }]))!;
  assert.equal(items.all().length, 3);
  assert.equal(items.find('a.jpg')?.voteAverage, 7);
});

test('feed content arriving before metadata refreshes once and ignores an archived activity', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  const g = globalThis as Record<string, unknown>, old = g.HTMLElement;
  g.HTMLElement = page.HTMLElement;
  const { host, emit } = events();
  let refreshed = 0;
  try {
    const snapshots = createFeedSnapshots(host, document, () => { refreshed++; });
    emit(event([entry]));
    document.body.innerHTML = '<div class="feed-item"></div>';
    document.body.firstElementChild!.dispatchEvent(new page.Event('update') as unknown as Event);
    document.body.innerHTML = '<div class="activity--active"><div class="activity__body"><div class="feed-item"><img class="feed-item__poster-img" src="/a.jpg"></div></div></div>';
    const card = document.querySelector<HTMLElement>('.feed-item')!;
    assert.equal(snapshots.current(), null);
    emit(event([entry]));
    assert.equal(refreshed, 1);
    emit(event([{ ...entry, card_id: 2 }]));
    assert.equal(snapshots.find(card, null)?.catalogId, 1);
    card.querySelector('img')!.setAttribute('src', '/b.jpg');
    assert.equal(snapshots.find(card, null), null);
  } finally { g.HTMLElement = old; await page.happyDOM.close(); }
});

test('a late row observer has no effect after removal and inactive rows cannot preload', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  const g = globalThis as Record<string, unknown>;
  const saved = { HTMLElement: g.HTMLElement, IntersectionObserver: g.IntersectionObserver, MutationObserver: g.MutationObserver };
  const callbacks: (() => void)[] = [];
  let updates = 0, observed = 0;
  const { host, emit } = events();
  document.body.innerHTML = '<div class="activity activity--active"><div class="items-line"><div class="card"></div></div></div>';
  const row = document.querySelector<HTMLElement>('.items-line')!, card = document.querySelector<HTMLElement>('.card')!;
  Object.assign(g, { HTMLElement: page.HTMLElement, MutationObserver: page.MutationObserver,
    IntersectionObserver: class {
      constructor(fn: (batch: unknown[], source: unknown) => void) {
        callbacks.push(() => fn([{ target: card, isIntersecting: true }], this));
      }
      observe() { observed++; }
      unobserve() {}
    } });
  try {
    const current = followCatalogRows(host, () => { updates++; });
    emit({ type: 'toggle', line: null });
    emit({ type: 'unrelated', line: { html: row } });
    emit({ type: 'toggle', line: { html: row }, data: { results: [{ id: 2 }] } });
    assert.equal(current()?.cards.length, 1);
    row.parentElement!.classList.remove('activity--active');
    assert.equal(current(), null);
    const nearby = createCatalogWindow({ defaultView: null } as Document, () => { updates++; });
    nearby.add(card);
    nearby.remove(card);
    callbacks[0]!();
    assert.equal(updates, 1);
    const collection = observeCards(document, () => {}, () => {}, () => false, '.badge');
    const before = observed;
    collection.observe(document.createElement('div'));
    document.body.insertAdjacentHTML('beforeend', '<svg><g></g></svg>');
    document.querySelector('g')!.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'text'));
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(observed, before);
  } finally { Object.assign(g, saved); await page.happyDOM.close(); }
});

test('without a host or enabled sources we do not claim a previous observation', () => {
  const g = globalThis as Record<string, unknown>, saved = g.window;
  g.window = {};
  try { whenLampaReady(() => assert.fail('unexpected start'), () => true); }
  finally { g.window = saved; }
  const owner = {} as Element;
  const seen: boolean[] = [];
  const preload = createListPreload({ preload(_items, _flags, previous) {
    seen.push(!!previous); return () => {};
  } }, () => ({ owner, cards: [] }), () => ({ enrich: true, imdb: false, kp: false }));
  preload.sync();
  preload.sync();
  assert.deepEqual(seen, [false, false]);
});

test('a numeric zero source cannot impersonate an unlabelled TMDB title', () => {
  const input = readCard({ id: 7, source: 0 });
  assert.equal(input?.catalog, '0');
});
