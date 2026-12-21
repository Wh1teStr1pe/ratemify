import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { presentDetailRatings } from '../../../src/presentation/lampa/presenters/detail_ratings_presenter';
import { drawDetailRatings } from '../../../src/presentation/lampa/views/detail_ratings_view';
import { installStyles } from '../../../src/presentation/lampa/views/styles';

for (const cardify of [true, false]) {
  test(cardify ? 'Cardify shows ratings beside the age label' : 'the default theme replaces native scores and preserves its fallback', async () => {
    const win = new Window();
    try {
      const native = '<div class="full-start__rate rate--tmdb"><div>6.0</div><div>TMDB</div></div>';
      win.document.body.innerHTML = '<div class="full-start-new ' + (cardify ? 'cardify' : '') + '"><div class="' +
        (cardify ? 'cardify__right' : 'full-start-new__right') + '"><div class="full-start-new__rate-line">' +
        (cardify ? '' : native) + '<div class="full-start__pg">16+</div><div class="full-start__status">Released</div></div></div></div>';
      const row = win.document.querySelector('.full-start-new__rate-line')!;
      const age = row.querySelector('.full-start__pg')!;
      const draw = (imdb: string | null, kp: string | null) => drawDetailRatings(row as unknown as HTMLElement, presentDetailRatings({ imdb, kp }));
      draw('8.1', '7.9');
      const badges = row.querySelectorAll('.full-start__rate.lpr-detail-score');
      assert.equal(badges.length, 2);
      assert.equal(badges[0]?.textContent, '8.1IMDB');
      assert.equal(badges[1]?.textContent, '7.9KP');
      assert.equal(badges[1]?.nextElementSibling, age);
      assert.equal(age.textContent, '16+');
      assert.ok(row.classList.contains('lpr-detail-active'));
      draw(null, '8.0');
      assert.equal(row.querySelectorAll('.lpr-detail-score').length, 1);
      assert.equal(row.querySelector('.lpr-detail-score'), badges[1]);
      draw(null, null);
      assert.equal(row.classList.contains('lpr-detail-active'), false);
      assert.equal(row.querySelector('.lpr-detail-score'), null);
      if (!cardify) assert.equal(row.querySelector('.rate--tmdb')?.textContent, '6.0TMDB');
    } finally { await win.happyDOM.close(); }
  });
}

test('a detail score label follows a changed score', async () => {
  const win = new Window();
  try {
    win.document.body.innerHTML = '<div class="full-start-new__rate-line"><div class="full-start__pg">16+</div></div>';
    const row = win.document.querySelector('.full-start-new__rate-line')! as unknown as HTMLElement;
    drawDetailRatings(row, presentDetailRatings({ imdb: '8.1', kp: '7.9' }));
    drawDetailRatings(row, presentDetailRatings({ imdb: '8.1', kp: '8.0' }));
    assert.deepEqual([...row.querySelectorAll('.lpr-detail-score > div')].map(node => node.textContent), ['8.1', 'IMDB', '8.0', 'KP']);
  } finally { await win.happyDOM.close(); }
});

test('the injected style hides the native TMDB, IMDb and Kinopoisk scores of an active detail row only', async () => {
  const win = new Window();
  try {
    installStyles(win.document as unknown as Document);
    win.document.body.innerHTML = ['lpr-detail-active', 'other'].map(row =>
      '<div class="' + row + '"><div class="rate--tmdb"></div><div class="rate--imdb"></div><div class="rate--kp"></div><div class="full-start__pg"></div></div>').join('');
    const shown = [...win.document.querySelectorAll('body > div > div')].map(node => win.getComputedStyle(node).display !== 'none');
    assert.deepEqual(shown, [false, false, false, true, true, true, true, true]);
  } finally { await win.happyDOM.close(); }
});

test('the injected style wins over an inline display Lampa sets on a native score', async () => {
  const win = new Window();
  try {
    installStyles(win.document as unknown as Document);
    win.document.body.innerHTML = '<div class="lpr-detail-active"><div class="rate--imdb" style="display:flex"></div></div>' +
      '<div class="card__view has-poster-ratings"><div class="card__vote" style="display:block"></div></div>';
    const shown = [...win.document.querySelectorAll('.rate--imdb, .card__vote')].map(node => win.getComputedStyle(node).display);
    assert.deepEqual(shown, ['none', 'none']);
  } finally { await win.happyDOM.close(); }
});

test('the poster badge stays at the top center whether the image comes before or after it', async () => {
  const win = new Window();
  try {
    installStyles(win.document as unknown as Document);
    for (const markup of ['<div class="lampa-poster-ratings">8.1</div><img>', '<img><div class="lampa-poster-ratings">8.1</div>']) {
      win.document.body.innerHTML = '<div class="card__view">' + markup + '</div>';
      const badge = win.getComputedStyle(win.document.querySelector('.lampa-poster-ratings')!);
      assert.deepEqual([badge.position, badge.top, badge.left, badge.transform, badge.zIndex, badge.pointerEvents],
        ['absolute', '5.6px', '50%', 'translateX(-50%)', '2', 'none'], markup);
    }
  } finally { await win.happyDOM.close(); }
});
