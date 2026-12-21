import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { presentPosterBadge } from '../../../src/presentation/lampa/presenters/poster_badge_presenter';
import { drawBadge as drawModel } from '../../../src/presentation/lampa/views/badge_view';

const drawBadge = (view: HTMLElement, ratings: { imdb: string | null; kp: string | null }) => drawModel(view, presentPosterBadge(ratings));

test('a real replacement hides the native score, identical scores reuse the node and an empty result restores it', async () => {
  const window = new Window();
  try {
    const view = window.document.createElement('div');
    view.innerHTML = '<div class="card__vote">7.0</div>';
    const element = view as unknown as HTMLElement;
    drawBadge(element, { imdb: '8.4', kp: null });
    const badge = view.querySelector('.lampa-poster-ratings');
    assert.equal(badge?.textContent, 'IMDb 8.4');
    assert.ok(view.classList.contains('has-poster-ratings'));
    const observer = new window.MutationObserver(() => {});
    observer.observe(view, { childList: true, attributes: true, subtree: true });
    drawBadge(element, { imdb: '8.4', kp: null });
    assert.equal(view.querySelector('.lampa-poster-ratings'), badge);
    assert.equal(observer.takeRecords().length, 0);
    drawBadge(element, { imdb: null, kp: null });
    assert.equal(view.classList.contains('has-poster-ratings'), false);
    assert.ok(view.querySelector('.card__vote'));
  } finally { await window.happyDOM.close(); }
});
