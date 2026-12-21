import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { followDetailPages, followScreenChanges, isAppReady } from '../../../src/presentation/lampa/host/host_event';
import type { LampaHost } from '../../../src/presentation/lampa/host/lampa_host';
import { whenLampaReady } from '../../../src/presentation/lampa/host/lampa_ready';

// A Lampa listener that lets the test emit events by name.
function listener() {
  const followers = new Map<string, ((event: unknown) => void)[]>();
  return {
    Listener: { follow: (name: string, callback: (event: unknown) => void) => { followers.set(name, [...followers.get(name) ?? [], callback]); } },
    emit: (name: string, event: unknown) => { for (const callback of followers.get(name) ?? []) callback(event); },
  };
}

// Runs `body` with happy-dom's HTMLElement and a manual animation frame as globals.
async function withDom(body: (window: Window, frames: (() => void)[]) => void | Promise<void>) {
  const window = new Window();
  const frames: (() => void)[] = [];
  const g = globalThis as Record<string, unknown>;
  const saved = { HTMLElement: g.HTMLElement, requestAnimationFrame: g.requestAnimationFrame };
  Object.assign(g, { HTMLElement: window.HTMLElement, requestAnimationFrame: (callback: () => void) => { frames.push(callback); return frames.length; } });
  try { await body(window, frames); }
  finally { Object.assign(g, saved); await window.happyDOM.close(); }
}

test('a finished detail page is reported with its element and movie, from a plain or a jQuery body', () => withDom(window => {
  const host = listener();
  const seen: [unknown, unknown][] = [];
  followDetailPages(host, (element, movie) => { seen.push([element, movie]); });
  const body = window.document.createElement('div');
  const movie = { id: 42 };
  host.emit('full', { type: 'complite', body, data: { movie } });
  host.emit('full', { type: 'complite', body: { 0: body, length: 1 }, data: { movie } });
  assert.deepEqual(seen, [[body, movie], [body, movie]]);
}));

test('a detail event without a movie object, a body element or the finished type is ignored', () => withDom(window => {
  const host = listener();
  let calls = 0;
  followDetailPages(host, () => { calls++; });
  const body = window.document.createElement('div');
  for (const event of [
    { type: 'complite', body, data: { movie: 42 } }, { type: 'complite', body, data: { movie: null } }, { type: 'complite', body, data: {} },
    { type: 'complite', body: {}, data: { movie: {} } }, { type: 'start', body, data: { movie: {} } }, null, 'complite',
  ]) host.emit('full', event);
  assert.equal(calls, 0);
}));

test('a started or restored screen is reported on the next frame, other activity events are not', () => withDom((_window, frames) => {
  const host = listener();
  let changes = 0;
  followScreenChanges(host, () => { changes++; });
  for (const type of ['start', 'archive', 'destroy', 'toggle']) host.emit('activity', { type });
  host.emit('activity', null);
  assert.deepEqual([changes, frames.length], [0, 2]);
  for (const frame of frames) frame();
  assert.equal(changes, 2);
}));

test('only an app event of the ready type means Lampa is ready', () => {
  assert.deepEqual([{ type: 'ready' }, { type: 'start' }, 'ready', null].map(isAppReady), [true, false, false, false]);
});

test('the plugin starts once, when Lampa reports it is ready', () => {
  const g = globalThis as Record<string, unknown>;
  const saved = g.window;
  const host = listener();
  const page: { Lampa: LampaHost; appready?: boolean; lampaPosterRatingsLoaded?: boolean } = { Lampa: host as unknown as LampaHost };
  g.window = page;
  try {
    let starts = 0;
    const start = () => { starts++; };
    whenLampaReady(start, isAppReady);
    whenLampaReady(start, isAppReady);
    host.emit('app', { type: 'start' });
    assert.equal(starts, 0);
    host.emit('app', { type: 'ready' });
    host.emit('app', { type: 'ready' });
    assert.deepEqual([starts, page.lampaPosterRatingsLoaded], [1, true]);
  } finally { g.window = saved; }
});

test('the plugin starts at once on a page where Lampa is already ready, but not a second time', () => {
  const g = globalThis as Record<string, unknown>;
  const saved = g.window;
  g.window = { Lampa: listener(), appready: true };
  try {
    let starts = 0;
    whenLampaReady(() => { starts++; }, isAppReady);
    whenLampaReady(() => { starts++; }, isAppReady);
    assert.equal(starts, 1);
  } finally { g.window = saved; }
});

test('detail events reject primitive payloads and keep a native element with indexed children', () => withDom(win => {
  const host = listener();
  const element = win.document.createElement('form');
  Object.assign(element, { 0: win.document.createElement('input') });
  const seen: string[] = [];
  followDetailPages(host, body => seen.push(body.tagName));
  const emit = (body: unknown, data: unknown) => host.emit('full', { type: 'complite', data, body });
  emit(element, 'invalid');
  emit(element, null);
  emit(null, { movie: {} });
  emit(1, { movie: {} });
  emit(element, { movie: {} });
  assert.deepEqual(seen, ['FORM']);
}));

test('a late detail can still arrive by event if the current activity is not readable at startup', () => withDom(win => {
  const events = listener();
  const host = { Listener: events.Listener, Activity: { active() { throw Error('Host starting'); } } };
  const seen: string[] = [];
  followDetailPages(host, body => { seen.push(body.tagName); });
  events.emit('full', { type: 'complite', data: { movie: { id: 8 } }, body: win.document.body });
  assert.deepEqual(seen, ['BODY']);
}));

import { activeTitle } from '../../../src/presentation/lampa/host/active_title';

test('late startup reads a validated title from its own activity, before any new events', () => withDom(win => {
  const events = listener();
  const body = win.document.body;
  const card = { id: 21, name: 'Title' };
  const full = { component: 'full', activity: { body }, card };
  let current: unknown = full;
  const host = { Listener: events.Listener, Activity: { active: () => current } };
  const seen: object[] = [];
  followDetailPages(host, (element, movie) => {
    assert.ok(element === (body as unknown as HTMLElement));
    seen.push(movie);
  });
  assert.deepEqual(seen, [card]);
  for (const bad of [null, 1, 'full', {}, { ...full, component: 'torrents' },
    { ...full, activity: {} }, { ...full, activity: { body: 1 } }, { ...full, movie: 'invalid' },
    { ...full, card: null }, Object.assign(() => {}, full),
    { ...full, activity: Object.assign(() => {}, { body }) }]) {
    current = bad;
    assert.equal(activeTitle(host, 'full'), null);
  }
  assert.equal(activeTitle({}, 'full'), null);
  assert.equal(activeTitle({ Activity: { active() { throw Error('unavailable'); } } }, 'full'), null);
}));
