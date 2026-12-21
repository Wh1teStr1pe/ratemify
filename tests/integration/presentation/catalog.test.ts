import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { followCatalogRows } from '../../../src/presentation/lampa/host/catalog_rows';
import { createCatalogWindow } from '../../../src/presentation/lampa/host/catalog_window';
import { createListPreload } from '../../../src/presentation/lampa/controllers/list_preload';
import { lampaTmdbCatalogs } from '../../../src/presentation/lampa/host/lampa_catalogs';

test('line events preload only identifiers from the selected, connected catalog row', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  const g = globalThis as Record<string, unknown>, old = g.HTMLElement;
  g.HTMLElement = page.HTMLElement;
  try {
    assert.deepEqual(lampaTmdbCatalogs, ['cub', 'tmdb']);
    let send!: (value: unknown) => void, changes = 0;
    const read = followCatalogRows({ Listener: { follow(key, fn) { assert.equal(key, 'line'); send = fn; } } }, () => changes++);
    document.body.innerHTML = '<div class="activity activity--active"><div class="items-line"></div><i></i></div>' +
      '<div class="activity"><aside class="items-line"></aside></div>';
    const row = document.querySelector<HTMLElement>('.items-line')!, other = document.querySelector('aside')!;
    const select = (html: unknown, data: unknown, type = 'toggle') => send({ line: { html }, data, type });
    const data = { results: [null, {}, { id: 1 }, { id: 2, episode_number: 1 }, { tmdb_id: 3 }] };
    for (const bad of [null, false, 1, {}, { type: 'toggle' }, { type: 'toggle', line: 42 }, { type: 'toggle', line: {} }]) send(bad);
    for (const bad of [null, [], document.querySelector('i'), other]) select(bad, data);
    assert.equal(changes, 0);
    for (const value of [null, 'bad', {}, { results: 'bad' }]) {
      select(row, value);
      assert.ok(read() === null);
    }
    select(row, data);
    select(other, data, 'destroy');
    select(row, {}, 'other');
    assert.equal(changes, 5);
    assert.ok(read()?.owner === row);
    assert.deepEqual(read()?.cards.map(card => card.catalogId ?? card.tmdbId), [1, 3]);
    select(row, data, 'destroy');
    assert.equal(changes, 6);
    assert.ok(read() === null);
    select(row, data);
    const parent = row.parentElement!;
    row.remove();
    assert.ok(read() === null);
    parent.appendChild(row);
    assert.ok(read() === null);
  } finally { g.HTMLElement = old; await page.happyDOM.close(); }
});

test('catalog observers use the scroll clip, reuse subscriptions and reject stale callbacks after a move', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  const g = globalThis as Record<string, unknown>, old = g.IntersectionObserver;
  const observers: Clip[] = [], events: string[] = [];
  class Clip {
    constructor(readonly notify: (items: unknown[], source: Clip) => void, readonly options: IntersectionObserverInit) { observers.push(this); }
    observe(item: Element) { events.push('+' + item.id); }
    unobserve(item: Element) { events.push('-' + item.id); }
    fire(target: Element, isIntersecting: boolean) { this.notify([{ target, isIntersecting }], this); }
  }
  g.IntersectionObserver = Clip;
  try {
    document.body.innerHTML = '<div class="scroll"><div class="scroll scroll--horizontal"><div class="items-line">' +
      '<div class="card" id="a"></div><i></i></div></div></div><section class="mapping--grid"><div class="card" id="b"></div></section><div class="card"></div>';
    const a = document.getElementById('a')!, b = document.getElementById('b')!;
    const seen: string[] = [];
    const catalog = createCatalogWindow(document, card => seen.push(card.id));
    assert.equal(catalog.add(document.querySelector('i')!), false);
    assert.ok(catalog.add(a) && catalog.add(a) && catalog.add(b));
    assert.deepEqual(events, ['+a', '+b']);
    const first = observers[0]!, second = observers[1]!;
    assert.ok(first.options.root === document.querySelector('.scroll') && second.options.root === null);
    const size = Math.ceil(page.innerHeight * 0.75);
    assert.equal(first.options.rootMargin, size + 'px 100% ' + (size * 2) + 'px 100%');
    catalog.redraw(card => seen.push(card.id));
    assert.deepEqual(seen, ['a', 'b']);
    first.fire(a, true);
    assert.equal(catalog.has(a), true);
    b.parentElement!.appendChild(a);
    catalog.add(a);
    assert.equal(catalog.has(a), false);
    first.fire(a, true);
    assert.deepEqual(seen, ['a', 'b', 'a']);
    second.fire(a, true);
    second.fire(a, false);
    assert.equal(catalog.has(a), false);
    second.fire(a, true);
    a.remove();
    second.fire(a, true);
    assert.equal(catalog.has(a), false);
    assert.equal(catalog.add(a), false);
    assert.deepEqual(events, ['+a', '+b', '-a', '+a', '-a']);
    assert.equal(observers.length, 2);
    assert.equal(seen.length, 7);
  } finally { g.IntersectionObserver = old; await page.happyDOM.close(); }
});

test('a list owns one preload per selection and keeps the previous observed batch across restarts', () => {
  const owner = {} as Element;
  const snapshot = { owner, cards: [] };
  let active = true;
  const flags = { imdb: true, kp: false, enrich: true };
  const ops: string[] = [];
  const list = createListPreload({ preload(_, __, previous) {
    ops.push(previous === snapshot.cards ? 'reuse' : 'start');
    return () => ops.push('cancel');
  } }, () => active ? snapshot : null, () => ({ ...flags }));
  list.sync();
  list.sync();
  for (const key of ['kp', 'imdb', 'enrich'] as const) {
    flags[key] = !flags[key];
    list.sync();
    list.sync();
  }
  active = false;
  list.sync();
  list.stop();
  assert.deepEqual(ops, ['start', 'cancel', 'reuse', 'cancel', 'reuse', 'cancel', 'reuse', 'cancel']);
});
