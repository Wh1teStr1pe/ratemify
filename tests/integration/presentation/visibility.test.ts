import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { observeCards } from '../../../src/presentation/lampa/host/observe_cards';

test('one render reconciles feed items, nearby posters and native redraws without redundant updates', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  const g = globalThis as Record<string, unknown>;
  const saved = { HTMLElement: g.HTMLElement, MutationObserver: g.MutationObserver, IntersectionObserver: g.IntersectionObserver };
  const views: View[] = [];
  class View {
    targets = new Set<Element>();
    constructor(readonly notify: (entries: unknown[], observer: View) => void) { views.push(this); }
    observe(item: Element) { this.targets.add(item); }
    unobserve(item: Element) { this.targets.delete(item); }
    fire(target: Element, isIntersecting: boolean) { this.notify([{ target, isIntersecting }], this); }
  }
  Object.assign(g, { HTMLElement: page.HTMLElement, MutationObserver: page.MutationObserver, IntersectionObserver: View });
  try {
    const calls: string[] = [];
    const scope = observeCards(document, item => calls.push(item.id), item => calls.push('-' + item.id),
      () => false, '.owned', () => calls.push('list'), item => calls.push('preview:' + item.id));
    const settle = async (...expected: string[]) => {
      await new Promise(resolve => setTimeout(resolve, 5));
      assert.deepEqual(calls.splice(0), expected);
    };
    const section = document.createElement('section');
    section.innerHTML = '<div class="feed-item" id="a"></div><div class="feed-item" id="b"></div>' +
      '<div class="items-line"><div class="card" id="p"></div></div><div class="card" id="loose"></div>';
    document.body.appendChild(section);
    await settle('a', 'b', 'preview:p', 'list');
    const a = document.getElementById('a')!, p = document.getElementById('p')!;
    const main = views[0]!, nearby = views[1]!;
    scope.observe(a);
    await settle();
    scope.redrawPreviews();
    nearby.fire(p, true);
    assert.equal(scope.inViewport(p), false);
    main.fire(p, true);
    main.fire(p, true);
    assert.equal(scope.inViewport(p), true);
    await settle('preview:p', 'p', 'p');
    main.fire(p, false);
    main.fire(a, false);
    await settle();
    main.fire(a, true);
    await settle('a');
    a.dispatchEvent(new page.Event('update') as unknown as Event);
    await settle('a');
    const host = document.createElement('div');
    host.innerHTML = '<div><img class="feed-item__poster-img" src="a.jpg"></div><div class="feed-item__info"></div>';
    a.append(...host.children);
    await settle('a', 'a');
    const img = a.querySelector('img')!, info = a.querySelector('.feed-item__info')!;
    img.setAttribute('src', 'b.jpg');
    await settle('a');
    info.textContent = '2026';
    await settle('a');
    a.firstElementChild!.remove();
    await settle('a');
    a.innerHTML = '<div><span class="owned"></span><i></i></div>';
    await settle();
    a.firstElementChild!.replaceChildren();
    await settle('a');
    a.appendChild(document.createTextNode('text'));
    await settle();
    a.remove();
    await settle('-a', 'list');
    assert.equal(scope.inViewport(a), false);
    p.remove();
    await settle('-p', 'list');
    assert.equal(nearby.targets.has(p), false);
  } finally { Object.assign(g, saved); await page.happyDOM.close(); }
});

test('mixed removals redraw once, ignoring native removals and non-element mutation targets', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  const g = globalThis as Record<string, unknown>, saved = {
    HTMLElement: g.HTMLElement, MutationObserver: g.MutationObserver, IntersectionObserver: g.IntersectionObserver,
  };
  let report!: (records: unknown[]) => void;
  Object.assign(g, {
    HTMLElement: page.HTMLElement,
    MutationObserver: class {
      constructor(fn: typeof report) { report = fn; }
      observe() {}
    },
    IntersectionObserver: class { observe() {} },
  });
  try {
    document.body.innerHTML = '<div class="feed-item"><header></header></div>';
    let calls = 0;
    observeCards(document, () => calls++, () => {}, () => false, '.owned');
    const header = document.querySelector('header')!;
    const child = document.createElement('span');
    const other = document.createElement('i');
    child.className = 'owned';
    const removed = (target: Node, ...removedNodes: Node[]) => ({ target, type: 'childList', removedNodes, addedNodes: [] });
    report([removed(header.parentElement!, child)]);
    assert.equal(calls, 1);
    report([removed(header, other), removed(document.createTextNode('test'), child)]);
    assert.equal(calls, 1);
    report([removed(header, child, other), removed(header, other, child)]);
    assert.equal(calls, 2);
  } finally { Object.assign(g, saved); await page.happyDOM.close(); }
});

test('the torrent header previews before intersection and restores a removed score', async () => {
  const page = new Window(), document = page.document as unknown as Document;
  const g = globalThis as Record<string, unknown>, saved = {
    HTMLElement: g.HTMLElement, MutationObserver: g.MutationObserver, IntersectionObserver: g.IntersectionObserver,
  };
  let show!: (batch: unknown[]) => void;
  Object.assign(g, {
    HTMLElement: page.HTMLElement, MutationObserver: page.MutationObserver,
    IntersectionObserver: class { constructor(cb: typeof show) { show = cb; } observe() {} },
  });
  try {
    document.body.innerHTML = '<header class="explorer-card__head"><div><b class="owned"></b></div></header>';
    const calls: string[] = [];
    observeCards(document, () => calls.push('visible'), () => {}, () => false, '.owned', () => {}, () => calls.push('preview'));
    assert.deepEqual(calls, ['preview']);
    show([{ target: document.querySelector('header'), isIntersecting: true }]);
    document.querySelector('.owned')!.remove();
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(calls, ['preview', 'visible', 'visible']);
  } finally { Object.assign(g, saved); await page.happyDOM.close(); }
});
