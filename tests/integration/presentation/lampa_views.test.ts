import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { activeRatingsView } from '../../../src/presentation/lampa/host/lampa_views';

test('a ratings view counts only while its card is connected and on the active screen or on no screen', async () => {
  const win = new Window();
  try {
    const card = (id: string) => '<div class="card" id="' + id + '"><div class="card__view"></div></div>';
    win.document.body.innerHTML = '<div class="activity activity--active">' + card('active') + '</div>' +
      '<div class="activity">' + card('hidden') + '</div>' + card('loose');
    const view = (element: unknown) => activeRatingsView(element as HTMLElement, false)?.className ?? null;
    const detached = win.document.createElement('div');
    detached.innerHTML = card('detached');
    assert.deepEqual(['active', 'hidden', 'loose'].map(id => view(win.document.getElementById(id))), ['card__view', null, 'card__view']);
    assert.equal(view(detached.firstElementChild), null);
  } finally { await win.happyDOM.close(); }
});
