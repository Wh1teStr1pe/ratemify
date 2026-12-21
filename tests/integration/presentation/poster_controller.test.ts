import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import type { PosterRatingsOutput, PosterRatingsService, PosterTracking } from '../../../src/application/contracts/poster_ratings';
import { present } from '../../../src/presentation/lampa/controllers/poster_controller';
import type { LampaHost } from '../../../src/presentation/lampa/host/lampa_host';

interface Started { readonly signature: string; readonly output: PosterRatingsOutput; disposed: boolean; redraws: number }

// A ratings service that records each tracking it starts. `keeps` decides whether a binding may go on.
function fakeService(options: { keeps: boolean; clear?: () => Promise<void> }) {
  const started: Started[] = [];
  const service: PosterRatingsService = {
    prepare: (input, preferences) => {
      const signature = String(input?.catalogId) + (preferences.imdb ? '+imdb' : '');
      return {
        signature, observation: input, tmdb: null, refreshes: false, preview: () => ({ imdb: null, kp: null }),
        keeps: () => options.keeps,
        start(output): PosterTracking {
          const record: Started = { signature, output, disposed: false, redraws: 0 };
          started.push(record);
          return { pending: false, redraw: () => { record.redraws++; }, dispose: () => { record.disposed = true; } };
        },
      };
    },
    preload: () => () => {},
    clear: options.clear ?? (async () => {}),
  };
  return { service, started };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

// Presents one poster card in happy-dom with a hand-driven IntersectionObserver, Lampa listener and animation frame.
async function withPoster(options: { keeps: boolean; clear?: () => Promise<void> }, body: (scene: {
  batches: string[]; observed: Set<Element>; toggle: () => void; window: Window; card: HTMLElement; started: Started[]; show: (card: HTMLElement, visible: boolean) => void;
  emit: (name: string, event: unknown) => void; frame: () => void; clearCache: () => void; prefs: Record<string, unknown>;
}) => Promise<void>) {
  const window = new Window();
  const document = window.document;
  document.body.innerHTML = '<div class="activity activity--active"><div class="card" id="poster"><div class="card__view"></div></div></div>';
  const card = document.getElementById('poster') as unknown as HTMLElement & { card_data?: unknown };
  card.card_data = { id: 7, media_type: 'movie' };
  const observed = new Set<Element>();
  const callbacks: ((entries: { target: Element; isIntersecting: boolean }[]) => void)[] = [];
  const frames: (() => void)[] = [];
  const followers = new Map<string, ((event: unknown) => void)[]>();
  const params: { onChange(): void }[] = [];
  const prefs: Record<string, unknown> = {};
  const host = {
    Listener: { follow: (name: string, callback: (event: unknown) => void) => { followers.set(name, [...followers.get(name) ?? [], callback]); } },
    Storage: { field: (name: string) => prefs[name] },
    SettingsApi: { addComponent: () => {}, addParam: (param: { onChange(): void }) => { params.push(param); } },
  } as unknown as LampaHost;
  const g = globalThis as Record<string, unknown>;
  const names = ['HTMLElement', 'MutationObserver', 'IntersectionObserver', 'requestAnimationFrame', 'document'] as const;
  const saved = Object.fromEntries(names.map(name => [name, g[name]]));
  Object.assign(g, {
    HTMLElement: window.HTMLElement, MutationObserver: window.MutationObserver, document,
    IntersectionObserver: class { constructor(callback: (entries: { target: Element; isIntersecting: boolean }[]) => void) { callbacks.push(callback); } observe(node: Element) { observed.add(node); } unobserve(node: Element) { observed.delete(node); } },
    requestAnimationFrame: (callback: () => void) => { frames.push(callback); return frames.length; },
  });
  try {
    const { service, started } = fakeService(options);
    const batches: string[] = [];
    present(host, { ...service, preload(cards) {
      batches.push('start ' + cards[0]?.catalogId);
      return () => batches.push('stop');
    } }, document as unknown as Document);
    await body({
      window, card, started, prefs, batches, observed, toggle: () => params[0]!.onChange(),
      show: (target, visible) => { for (const callback of callbacks) callback([{ target, isIntersecting: visible }]); },
      emit: (name, event) => { for (const callback of followers.get(name) ?? []) callback(event); },
      frame: () => { for (const callback of frames.splice(0)) callback(); },
      clearCache: () => params[params.length - 1]!.onChange(),
    });
  } finally { Object.assign(g, saved); await window.happyDOM.close(); }
}

test('clearing the cache restarts the tracking of every visible poster, also when the clear fails', async () => {
  for (const clear of [async () => {}, () => Promise.reject(new Error('blocked'))]) {
    await withPoster({ keeps: true, clear }, async ({ card, started, show, clearCache }) => {
      show(card, true);
      clearCache();
      await settle();
      assert.deepEqual(started.map(({ disposed }) => disposed), [true, false]);
    });
  }
});

test('a poster that leaves the screen stops its tracking and starts a new one when it returns', async () => {
  await withPoster({ keeps: true }, async ({ card, started, show }) => {
    show(card, true);
    show(card, false);
    assert.equal(started[0]!.disposed, true);
    show(card, true);
    assert.deepEqual(started.map(({ disposed }) => disposed), [true, false]);
  });
});

test('a replaced tracking is no longer current, even with the same signature and view', async () => {
  await withPoster({ keeps: false }, async ({ card, started, show }) => {
    show(card, true);
    show(card, false);
    show(card, true);
    assert.equal(started.length, 2);
    assert.deepEqual([started[0]!.output.isCurrent(), started[1]!.output.isCurrent()], [false, true]);
  });
});

test('a poster on a screen that became inactive stops its tracking at the next screen change', async () => {
  await withPoster({ keeps: true }, async ({ window, card, started, show, emit, frame }) => {
    show(card, true);
    window.document.querySelector('.activity')!.classList.remove('activity--active');
    emit('activity', { type: 'start' });
    assert.equal(started[0]!.disposed, false);
    frame();
    assert.deepEqual(started.map(({ disposed }) => disposed), [true]);
  });
});

test('a screen change applies new preferences to the visible posters', async () => {
  await withPoster({ keeps: true }, async ({ card, started, show, emit, frame, prefs }) => {
    show(card, true);
    prefs.poster_ratings_imdb = false;
    emit('activity', { type: 'archive' });
    frame();
    assert.deepEqual(started.map(({ signature }) => signature), ['7+imdb', '7']);
  });
});

test('a poster whose ratings view Lampa replaced starts again instead of redrawing the old view', async () => {
  await withPoster({ keeps: true }, async ({ window, card, started, show }) => {
    show(card, true);
    card.querySelector('.card__view')!.remove();
    const view = window.document.createElement('div');
    view.className = 'card__view';
    card.append(view as unknown as Node);
    card.dispatchEvent(new window.Event('update') as unknown as Event);
    await settle();
    assert.deepEqual([started.length, started[0]!.redraws, started[0]!.disposed], [2, 0, true]);
  });
});

test('a detail page that is not on screen yet is not tracked until it becomes visible', async () => {
  await withPoster({ keeps: true }, async ({ window, started, show, emit }) => {
    const page = window.document.createElement('div');
    page.innerHTML = '<div class="full-start-new"><div class="full-start-new__rate-line"></div></div>';
    window.document.querySelector('.activity')!.append(page);
    const header = page.querySelector('.full-start-new') as unknown as HTMLElement;
    emit('full', { type: 'complite', body: page, data: { movie: { id: 9 } } });
    assert.equal(started.length, 0);
    show(header, true);
    assert.deepEqual(started.map(({ signature }) => signature), ['9+imdb']);
  });
});

test('a full event without a rating header cannot bind a detached view', async () => {
  await withPoster({ keeps: true }, async ({ emit, card, started }) => {
    emit('full', { type: 'complite', data: { movie: { id: 1 } }, body: card });
    assert.equal(started.length, 0);
  });
});

import { createRatingBindings } from '../../../src/presentation/lampa/controllers/rating_bindings';

test('a mounted target without a custom priority is visible by default', () => {
  const { service, started } = fakeService({ keeps: false });
  const element = {} as HTMLElement;
  const bindings = createRatingBindings(() => ({ element, input: null, show() {} }),
    input => service.prepare(input, { imdb: true, kp: true, enrich: true }));
  bindings.update(element);
  assert.equal(started[0]!.output.priority?.(), 'visible');
  bindings.detach(element);
});

test('bindings preview unbound cards, keep current views and replace changed inputs or nodes', () => {
  const { service, started } = fakeService({ keeps: true });
  const card = {} as HTMLElement;
  const drawn: string[] = [];
  let active = true, id = 1, element = card;
  const bindings = createRatingBindings(() => active ? {
    element, input: { type: 'tv', catalog: null, tmdbId: null, catalogId: id, kp: null, imdb: null },
    show(ratings) { drawn.push(ratings.imdb ?? 'preview'); },
  } : null, input => service.prepare(input, { imdb: true, kp: true, enrich: false }));
  bindings.preview(card);
  bindings.update(card);
  bindings.preview(card);
  bindings.update(card);
  const first = started[0]!;
  assert.ok(first.output.isCurrent());
  first.output.show({ imdb: '7.5', kp: null });
  assert.equal(first.redraws, 1);
  assert.deepEqual(drawn, ['preview', '7.5']);
  id++;
  assert.equal(first.output.isCurrent(), false);
  assert.equal(started[1]?.signature, '2+imdb');
  element = {} as HTMLElement;
  assert.equal(started[1]!.output.isCurrent(), false);
  active = false;
  assert.equal(started[2]!.output.isCurrent(), false);
  bindings.preview(card);
  assert.deepEqual(started.map(record => record.disposed), [true, true, true]);
});

test('native detail events update visible headers in place and retain detail priority', async () => {
  await withPoster({ keeps: true }, async ({ window, emit, show, started }) => {
    const header = window.document.createElement('div');
    header.className = 'full-start-new';
    header.innerHTML = '<div class="full-start-new__rate-line"></div>';
    window.document.body.append(header);
    const open = (id: number) => emit('full', { type: 'complite', data: { movie: { id } }, body: header });
    open(1);
    show(header as unknown as HTMLElement, true);
    open(2);
    assert.deepEqual(started.map(r => r.signature), ['1+imdb', '2+imdb']);
    const output = started[1]!.output;
    assert.equal(output.priority?.(), 'detail');
    output.show({ imdb: '7.8', kp: null });
    assert.equal(header.querySelector('.lpr-detail-score')?.textContent, '7.8IMDB');
  });
});

test('settings withdrawal runs before the next animation frame even with one active source', async () => {
  await withPoster({ keeps: true }, async ({ window, emit, show, started, card, prefs }) => {
    assert.ok(window.document.head.textContent.includes('.lampa-poster-ratings'));
    show(card, true);
    const output = started[0]!.output;
    assert.equal(output.priority?.(), 'visible');
    output.show({ imdb: '7.8', kp: null });
    assert.equal(card.querySelector('.lampa-poster-ratings')?.textContent, 'IMDb 7.8');
    const start = () => emit('activity', { type: 'start' });
    prefs.poster_ratings_kp = false;
    start();
    assert.equal(started[0]!.redraws, 0);
    prefs.poster_ratings_enrich = false;
    start();
    assert.equal(started[0]!.redraws, 1);
    prefs.poster_ratings_enrich = true;
    prefs.poster_ratings_imdb = false;
    start();
    assert.equal(started[0]!.disposed, true);
  });
});

import { createRatingTargets } from '../../../src/presentation/lampa/controllers/rating_targets';

test('viewport changes reprioritize both poster and feed without a new target', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  try {
    let visible = false;
    const { read: target } = createRatingTargets(new WeakMap(), () => ({ info: null, metadata: '', input: null }), () => visible);
    document.body.innerHTML = '<div class="feed-item"><header class="feed-item__head"></header></div><div class="card"><div class="card__view"></div></div>';
    for (const item of document.querySelectorAll<HTMLElement>('.feed-item,.card')) {
      visible = false;
      const view = target(item)!;
      assert.equal(view.priority?.(), 'background');
      visible = true;
      assert.equal(view.priority?.(), 'visible');
      view.show({ imdb: '8.5', kp: null }, null);
      assert.ok(item.querySelector('.lpr-feed-score,.lampa-poster-ratings')?.textContent?.includes('8.5'));
    }
  } finally { await page.happyDOM.close(); }
});

test('row preload stops before clear and restarts on preference changes with the current row', async () => {
  let cleared = 0;
  await withPoster({ keeps: true, clear: async () => { cleared++; } }, async ({ card, batches, emit, clearCache, toggle }) => {
    const row = card.parentElement!;
    row.classList.add('items-line');
    emit('line', { type: 'toggle', line: { html: row }, data: { results: [{ id: 8 }] } });
    assert.deepEqual(batches, ['start 8']);
    toggle();
    await settle();
    assert.deepEqual(batches, ['start 8', 'stop', 'start 8']);
    clearCache();
    assert.equal(cleared, 1);
    assert.equal(batches[batches.length - 1], 'stop');
    await settle();
    assert.equal(batches[batches.length - 1], 'start 8');
  });
});

test('a known detail is observed immediately and when reattached without another full event', async () => {
  await withPoster({ keeps: true }, async ({ window, emit, observed }) => {
    const document = window.document as unknown as Document;
    const header = document.createElement('div');
    header.className = 'full-start-new';
    document.body.appendChild(header);
    await settle();
    assert.ok(!observed.has(header));
    emit('full', { type: 'complite', data: { movie: { id: 1 } }, body: header });
    assert.ok(observed.has(header));
    header.remove();
    await settle();
    assert.ok(!observed.has(header));
    document.body.appendChild(header);
    await settle();
    assert.ok(observed.has(header));
  });
});

test('a screen refresh previews unmounted row scores before the card enters the viewport', async () => {
  await withPoster({ keeps: true }, async ({ window, card, emit, frame }) => {
    card.parentElement!.classList.add('items-line');
    const view = card.querySelector('.card__view')!;
    view.innerHTML = '<span class="lampa-poster-ratings">stale</span>';
    assert.ok(window.document.body.contains(window.document.getElementById('poster')!));
    emit('activity', { type: 'start' });
    frame();
    assert.equal(view.children.length, 0);
  });
});

test('feed scores belong to the header and read its own input, not poster data', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  try {
    const item = document.createElement('div');
    document.body.appendChild(item);
    item.className = 'feed-item';
    item.innerHTML = '<div class="feed-item__head"></div>';
    const input = { type: 'movie', catalogId: 6, tmdbId: null, catalog: null, kp: null, imdb: 8 } as const;
    const { read: target } = createRatingTargets(new WeakMap(), () => ({ info: null, metadata: '', input }), () => true);
    const feed = target(item)!;
    assert.equal(feed.input, input);
    feed.show({ imdb: '8.0', kp: null }, null);
    assert.equal(item.querySelector('.lpr-feed-score')?.textContent, '8.0IMDB');
  } finally { await page.happyDOM.close(); }
});

test('a synchronous detach during initial drawing releases the late tracking handle', () => {
  const { service, started } = fakeService({ keeps: false });
  const element = {} as HTMLElement;
  const bindings = createRatingBindings(() => ({ element, input: null, show() {} }), input => {
    const plan = service.prepare(input, { imdb: true, kp: true, enrich: false });
    return { ...plan, start(output) {
      bindings.detach(element);
      assert.equal(output.isCurrent(), false);
      return plan.start(output);
    } };
  });
  bindings.update(element);
  assert.equal(started[0]!.disposed, true);
});

test('extension artwork failures cannot interrupt catalog discovery in the same render', async () => {
  await withPoster({ keeps: true }, async ({ window, observed }) => {
    const body = window.document.body;
    const mount = window.document.createElement('section');
    mount.innerHTML = '<div class="extensions__item"><div class="extensions__item-name">Custom</div>' +
      '<div class="extensions__item-descr">https://wh1testr1pe.github.io/ratemify/ratemify.js</div></div>' +
      '<div class="card" id="following"></div>';
    const label = mount.querySelector('.extensions__item-name')!;
    let attempted = 0;
    label.insertAdjacentHTML = () => { attempted++; throw new TypeError('HTML forbidden'); };
    body.append(mount);
    await settle();
    assert.equal(attempted, 1);
    assert.equal(label.textContent, 'Custom');
    assert.ok([...observed].some(card => card.id === 'following'));
  });
});

test('extension marks follow URL changes and never create movie subscriptions', async () => {
  await withPoster({ keeps: true }, async ({ window, started }) => {
    const entry = window.document.createElement('div');
    entry.className = 'extensions__item';
    entry.innerHTML = '<div class="extensions__item-name">Ratemify</div><div class="extensions__item-descr"></div>';
    const label = entry.firstElementChild!;
    const link = entry.lastElementChild!;
    window.document.body.append(entry);
    await settle();
    const site = 'https://wh1testr1pe.github.io/ratemify/';
    for (const suffix of ['ratemify.js', 'preview/ratemify.js']) {
      link.textContent = site + suffix;
      await settle();
      const svg = label.querySelector('svg.ratemify-mark');
      assert.ok(svg);
      assert.equal(svg.querySelector('style'), null);
      link.textContent = site + suffix;
      await settle();
      assert.equal(label.querySelectorAll('svg').length, 1);
      assert.equal(label.querySelector('svg'), svg);
      link.textContent = site + suffix + '.other';
      await settle();
      assert.equal(label.querySelector('svg'), null);
    }
    assert.equal(started.length, 0);
  });
});
