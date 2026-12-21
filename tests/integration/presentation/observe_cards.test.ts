import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { observeCards } from '../../../src/presentation/lampa/host/observe_cards';

test('observeCards finds, watches and listens on the document it is given, not the global one', async () => {
  const own = new Window();
  const other = new Window();
  own.document.body.innerHTML = '<div class="card" id="mine"></div>';
  const seen: string[] = [];
  const g = globalThis as Record<string, unknown>;
  const saved = { document: g.document, HTMLElement: g.HTMLElement, MutationObserver: g.MutationObserver, IntersectionObserver: g.IntersectionObserver };
  Object.assign(g, {
    document: other.document, HTMLElement: own.HTMLElement, MutationObserver: own.MutationObserver,
    IntersectionObserver: class { observe(target: Element) { seen.push(target.id); } unobserve() {} },
  });
  try {
    observeCards(own.document as unknown as Document, () => {}, () => {}, () => false, '.x');
    own.document.body.insertAdjacentHTML('beforeend', '<div class="card" id="added"></div>');
    other.document.body.innerHTML = '<div class="card" id="foreign"></div>';
    await new Promise(resolve => setTimeout(resolve, 0));
    own.document.getElementById('mine')!.dispatchEvent(new own.Event('visible', { bubbles: true }));
    other.document.getElementById('foreign')!.dispatchEvent(new other.Event('visible', { bubbles: true }));
    assert.deepEqual(seen, ['mine', 'added', 'mine']);
  } finally { Object.assign(g, saved); await own.happyDOM.close(); await other.happyDOM.close(); }
});

// A document with posters and a detail header, a controllable intersection observer and a log
// of the updates and detaches observeCards asks for.
async function observed(run: (page: {
  readonly document: Document; readonly log: string[]; readonly observing: Set<Element>; readonly visible: ReadonlySet<Element>;
  intersect: (id: string, isIntersecting: boolean) => void; report: (target: Element, isIntersecting: boolean) => void;
  settle: () => Promise<void>; byId: (id: string) => HTMLElement;
}) => Promise<void>) {
  const window = new Window();
  const document = window.document as unknown as Document;
  document.body.innerHTML = '<div class="card" id="a"><div class="card__view" id="a-view"><b class="owned" id="a-badge"></b><b class="owned" id="a-badge2"></b><i id="a-native"></i></div></div>' +
    '<div class="card" id="b"><div class="card__view" id="b-view"><b class="owned" id="b-badge"></b></div></div>' +
    '<div class="full-start-new" id="d"><div class="full-start-new__rate-line" id="d-rates"><b class="owned" id="d-score"></b></div></div>' +
    '<div class="other" id="o"></div><section id="shelf"></section>';
  const observing = new Set<Element>();
  let report: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => {};
  const g = globalThis as Record<string, unknown>;
  const saved = { HTMLElement: g.HTMLElement, MutationObserver: g.MutationObserver, IntersectionObserver: g.IntersectionObserver };
  Object.assign(g, {
    HTMLElement: window.HTMLElement, MutationObserver: window.MutationObserver,
    IntersectionObserver: class {
      constructor(callback: typeof report) { report = callback; }
      observe(target: Element) { observing.add(target); }
      unobserve(target: Element) { observing.delete(target); }
    },
  });
  const log: string[] = [];
  try {
    const { visible } = observeCards(document, card => log.push('update ' + card.id), card => log.push('detach ' + card.id),
      card => card.matches('.full-start-new'), '.owned');
    const byId = (id: string) => document.getElementById(id) as HTMLElement;
    await run({
      document, log, observing, visible, byId,
      intersect: (id, isIntersecting) => report([{ target: byId(id), isIntersecting }]),
      report: (target, isIntersecting) => report([{ target, isIntersecting }]),
      settle: () => new Promise(resolve => setTimeout(resolve, 0)),
    });
  } finally { Object.assign(g, saved); await window.happyDOM.close(); }
}

test('a card in view is updated only while connected, and leaving the view detaches it', async () => {
  await observed(async ({ log, visible, intersect, report, byId, settle }) => {
    intersect('a', true);
    assert.deepEqual([log, visible.has(byId('a'))], [['update a'], true]);
    const b = byId('b');
    b.remove();
    await settle();
    log.length = 0;
    report(b, true);
    assert.deepEqual(log, ['detach b']);
    log.length = 0;
    intersect('a', false);
    assert.deepEqual([log, visible.has(byId('a'))], [['detach a'], false]);
  });
});

test('content added to a card or detail in view updates it, in a card out of view it does not', async () => {
  await observed(async ({ log, document, intersect, byId, settle }) => {
    intersect('a', true);
    intersect('d', true);
    log.length = 0;
    for (const [parent, html] of [['a', '<div class="card__view"></div>'], ['b', '<div class="card__view"></div>'],
      ['d', '<div class="full-start-new__rate-line"></div>'], ['d', '<div class="full-start__status"></div>'], ['d', '<div class="full-start__pg"></div>']]) {
      byId(parent ?? '').insertAdjacentHTML('beforeend', html ?? '');
      await settle();
    }
    assert.deepEqual(log, ['update a', 'update d', 'update d', 'update d']);
    assert.ok(document.querySelector('.other'));
  });
});

test('a removed poster is detached and no longer observed, a moved one stays', async () => {
  await observed(async ({ log, observing, visible, intersect, byId, settle }) => {
    intersect('a', true);
    intersect('b', true);
    log.length = 0;
    const a = byId('a');
    a.remove();
    await settle();
    assert.deepEqual([log, observing.has(a), visible.has(a)], [['detach a'], false, false]);
    log.length = 0;
    byId('shelf').append(byId('b'));
    await settle();
    assert.deepEqual(log.filter(entry => entry.startsWith('detach')), []);
  });
});

test('removing what the plugin drew redraws a card or detail in view once, other removals do not', async () => {
  await observed(async ({ log, intersect, byId, settle }) => {
    intersect('a', true);
    intersect('d', true);
    log.length = 0;
    byId('a-native').remove();
    byId('b-badge').remove();
    await settle();
    assert.deepEqual(log, []);
    byId('a-badge').remove();
    byId('a-badge2').remove();
    byId('d-score').remove();
    await settle();
    assert.deepEqual(log, ['update a', 'update d']);
  });
});

test('a visible or update event observes a poster and updates it after the event when it is in view', async () => {
  await observed(async ({ document, log, observing, intersect, byId }) => {
    const fire = (id: string, name: string) => byId(id).dispatchEvent(new (document.defaultView as unknown as { Event: typeof Event }).Event(name, { bubbles: true }));
    fire('o', 'visible');
    fire('b', 'update');
    assert.deepEqual([observing.has(byId('o')), observing.has(byId('b'))], [false, true]);
    intersect('a', true);
    log.length = 0;
    fire('a', 'visible');
    fire('b', 'visible');
    assert.deepEqual(log, []);
    await Promise.resolve();
    assert.deepEqual(log, ['update a']);
  });
});
