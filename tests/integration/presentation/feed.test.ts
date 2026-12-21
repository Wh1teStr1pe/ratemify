import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { readFeedResponse, sameFeedTitle, posterFile } from '../../../src/presentation/lampa/host/feed_index';
import { followFeedCards } from '../../../src/presentation/lampa/host/feed_cards';

const response = (result: unknown[], url: unknown = '/api/feed/all?lang=en') => ({ params: { url }, data: { result } });
const entry = (id: number | string, fields: object = {}) => ({ card_id: id, card_type: 'tv', data: { poster_path: '/a.jpg', ...fields } });

test('feed lookup accepts only matching response paths, title IDs and scalar identities', () => {
  for (const url of ['/api/feed/allOther', ['/api/feed/all'], '/api/list']) assert.equal(readFeedResponse(response([], url)), null);
  const event = response([]);
  for (const data of [null, {}, { result: {} }]) assert.equal(readFeedResponse({ ...event, data }), null);
  const invalid = [null, 1, {}, { ...entry(2), data: 'invalid' }, { ...entry(2), card_type: 'season' }, { ...entry(3), card_type: '' },
    entry(2, { tmdb_id: false }),
    { ...entry(2), card_id: [2] }, entry(2, { id: [2] }), entry(2, { id: 3 }), entry(2, { tmdb_id: [8] }),
    entry(2, { episode_number: 1 }), entry(2, { source: {} })];
  const lookup = readFeedResponse(response([...invalid, entry('2', { id: 2, tmdb_id: '8' }),
    entry(3, { poster_path: 'img_broken.svg' }), entry(4, { poster_path: null })]))!;
  assert.deepEqual(lookup.all().map(c => c.catalogId), ['2', 3, 4]);
  assert.equal(lookup.find('img_broken.svg'), null);
  assert.equal(lookup.find('/other/a.jpg#hi')?.tmdbId, '8');
  assert.equal(posterFile(42), undefined);
});

test('feed identity compares both sources, accepts numeric strings and never aliases a missing TMDB ID', () => {
  const item = readFeedResponse(response([entry(2, { tmdb_id: 8 })]))!.all()[0]!;
  assert.ok(sameFeedTitle(item, { ...item, tmdbId: '8', catalogId: '2' }));
  for (const other of [{ ...item, type: 'movie' as const }, { ...item, catalog: 'other' },
    { ...item, catalogId: 3 }, { ...item, tmdbId: '9' }]) assert.equal(sameFeedTitle(item, other), false);
  for (const [a, b] of [[null, 'null'], ['null', null]] as const) {
    assert.equal(sameFeedTitle({ ...item, tmdbId: a }, { ...item, tmdbId: b }), false);
  }
  const lookup = (ids: number[]) => readFeedResponse(response(ids.map((id, i) =>
    entry(id, i ? { kp_rating: 7, imdb_rating: 9 } : { imdb_rating: 6 }))))!.find('a.jpg');
  assert.equal(lookup([1, 2, 1]), null);
  assert.equal(lookup([1, 1])?.kp, 7);
  assert.equal(lookup([1, 1])?.imdb, 6);
});

test('feed snapshots advance on redraw, image or text change and preserve ownership of inline votes', async () => {
  const win = new Window(), document = win.document as unknown as Document;
  const g = globalThis as Record<string, unknown>, saved = g.HTMLElement;
  g.HTMLElement = win.HTMLElement;
  try {
    let receive!: (value: unknown) => void, changes = 0;
    const feed = followFeedCards({ Listener: { follow(name, callback) {
      assert.equal(name, 'request_secuses');
      receive = callback;
    } } }, document, () => { changes++; });
    document.body.innerHTML = '<div class="activity--active"><div class="activity__body"></div></div>';
    const body = document.querySelector('.activity__body')!;
    const item = document.createElement('div');
    item.className = 'feed-item';
    body.appendChild(item);
    assert.equal(feed.read(item).input, null, 'the first item may mount before the feed response');
    receive(response([entry(9)]));
    item.innerHTML = '<img class="feed-item__poster-img" src="/a.jpg">';
    assert.equal(feed.read(item).input?.catalogId, 9);
    item.remove();
    changes = 0;
    item.replaceChildren();
    assert.deepEqual(feed.read(item), { input: null, info: null, metadata: '' });
    body.appendChild(item);
    assert.ok(feed.read(item).input === null);
    item.dispatchEvent(new win.Event('update') as unknown as Event);
    document.dispatchEvent(new win.Event('update') as unknown as Event);
    item.remove();
    receive(response([entry(1)]));
    assert.ok(feed.current() === null);
    assert.equal(changes, 0);
    item.innerHTML = '<img class="feed-item__poster-img" src="/a.jpg"><div class="feed-item__info"></div>';
    const info = item.querySelector('div')!, image = item.querySelector('img')!;
    info.textContent = '2025 / UK / imdb 7,2 / KP 8 / IMDB 6.1x / UK KP 8';
    assert.equal(feed.read(item).input?.imdb, '7,2');
    body.appendChild(item);
    const read = () => feed.read(item);
    assert.equal(read().metadata, '2025 / UK / IMDB 6.1x / UK KP 8');
    assert.equal(read().info, info);
    assert.deepEqual(read().input?.inline, { imdb: '7,2', kp: '8' });
    assert.ok(feed.current()?.owner === body);
    assert.equal(feed.current()?.cards[0]?.catalogId, 1);
    receive(response([entry(2)]));
    receive({});
    assert.equal(read().input?.catalogId, 1);
    item.dispatchEvent(new win.Event('update') as unknown as Event);
    assert.equal(read().input?.catalogId, 2);
    assert.equal(read().input?.inline, undefined);
    assert.equal(changes, 0);
    await Promise.resolve();
    assert.equal(changes, 1);
    info.textContent = '2026 / KP 8.5';
    assert.deepEqual(read().input?.inline, { imdb: null, kp: '8.5' });
    receive(response([entry(3)]));
    image.src = '/img_broken.svg';
    assert.equal(read().input, null);
    assert.equal(feed.current()?.cards[0]?.catalogId, 2);
    image.src = '/a.jpg';
    info.textContent = '2026 / IMDB 7.8';
    assert.equal(read().input?.catalogId, 3);
    receive(response([entry(4, { poster_path: '/b.jpg' })]));
    image.src = '/b.jpg';
    assert.equal(read().input?.catalogId, 4);
    receive(response([entry(5, { poster_path: '/b.jpg' })]));
    const other = item.cloneNode(true) as HTMLElement;
    body.replaceChildren(other);
    assert.equal(feed.read(other).input?.catalogId, 5);
    await Promise.resolve();
    assert.equal(changes, 4);
    receive(response([entry(6)]));
    body.replaceChildren();
    receive(response([entry(7)]));
    body.appendChild(item);
    image.src = '/a.jpg';
    assert.equal(read().input?.catalogId, 7);
    body.replaceChildren();
    info.textContent = 'KP 10 / IMDB 7.83';
    assert.deepEqual([read().input?.kp, read().input?.imdb], ['10', '7.83']);
    info.textContent = 'UK / KP 6.7';
    assert.equal(read().input?.kp, '6.7');
    info.textContent = 'UK / IMDB 8';
    assert.equal(read().input?.imdb, '8');
    info.textContent = 'UK';
    assert.equal(read().input, null);
  } finally { g.HTMLElement = saved; await win.happyDOM.close(); }
});

test('only item updates release a snapshot and missing activity context never throws', async () => {
  const win = new Window(), document = win.document as unknown as Document;
  const g = globalThis as Record<string, unknown>, saved = g.HTMLElement;
  g.HTMLElement = win.HTMLElement;
  try {
    let dispatch!: (payload: unknown) => void, update!: (event: { target: EventTarget }) => void;
    const host = { Listener: { follow(_event: string, callback: typeof dispatch) { dispatch = callback; } } };
    const observer = {
      querySelector: document.querySelector.bind(document),
      addEventListener(_name: string, callback: typeof update) { update = callback; },
    } as unknown as Document;
    const feed = followFeedCards(host, observer, () => {});
    const item = document.createElement('div');
    item.className = 'feed-item';
    update({ target: document });
    update({ target: item });
    document.body.innerHTML = '<div class="activity--active"><div class="activity__body"></div></div>';
    document.querySelector('.activity__body')!.appendChild(item);
    update({ target: item });
    dispatch(response([entry(1)]));
    dispatch(response([entry(2)]));
    item.className = 'archived';
    update({ target: item });
    item.className = 'feed-item';
    feed.read(item);
    assert.equal(feed.current()?.cards[0]?.catalogId, 1);
    update({ target: item });
    feed.read(item);
    assert.equal(feed.current()?.cards[0]?.catalogId, 2);
  } finally { g.HTMLElement = saved; await win.happyDOM.close(); }
});
