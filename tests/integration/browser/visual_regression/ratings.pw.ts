import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const fixture = readFileSync('tests/fixtures/browser/detail_page.html', 'utf8');
test.beforeEach(async ({ page }) => {
  await page.setContent(fixture);
  const fonts = [400, 700].map(weight => {
    const data = readFileSync(weight === 400 ? require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff2') :
      require.resolve('@fontsource/inter/files/inter-latin-700-normal.woff2'), 'base64');
    return '@font-face{font-family:Reference;font-weight:' + weight + ';src:url(data:font/woff2;base64,' + data + ')}';
  }).join('');
  await page.addStyleTag({ content: fonts + `
    body{font-family:Reference,sans-serif;background:#253142;color:#fff;margin:0}
    .card__view{background:#38618d;position:relative;width:14em;height:7em}
    .activity{padding:10px;overflow:hidden}
    .feed-item__head{display:flex;align-items:center}
    .feed-item__label{padding:.35em;background:#207055}
    .full-start__rate{background:#142135;border-radius:.2em}
    .full-start-new__right{padding:6px}
  ` });
  await page.evaluate(async () => { await Promise.all([400, 700].map(n => document.fonts.load(n + ' 20px Reference'))); });
  await page.addScriptTag({ path: 'ratemify.js' });
});

for (const size of [16, 22]) for (const kind of ['poster', 'feed', 'standard', 'cardify']) {
  test(kind + ' at ' + size, async ({ page }) => {
    await page.evaluate(({ size, kind }) => {
      const area = document.querySelector<HTMLElement>('.activity')!;
      area.style.fontSize = size + 'px';
      const movie = { id: 1, imdb_rating: 7.5, kp_rating: 7.8, vote_average: 8.2 };
      if (kind === 'poster') {
        area.innerHTML = '<div class="card"><div class="card__view"></div></div>';
        Object.assign(area.querySelector('.card')!, { card_data: movie });
      } else if (kind === 'feed') {
        area.innerHTML = '<div class="activity__body"><div class="feed"><div class="feed-item"><img hidden class="feed-item__poster-img" src="data:,fixture.jpg"><div class="feed-item__head"><div class="feed-item__label">New</div></div><div class="feed-item__info">2026 / IMDB 7.5 / KP 7.8</div></div></div></div>';
        document.dispatchEvent(new CustomEvent('request_secuses', { detail: {
          params: { url: '/api/feed/all' },
          data: { result: [{ card_id: 1, card_type: 'movie', data: { ...movie, poster_path: 'data:,fixture.jpg' } }] },
        } }));
      } else {
        const clone = (id: string) => document.querySelector<HTMLTemplateElement>('#' + id)!.content.cloneNode(true);
        const right = document.querySelector('.full-start-new__right')!;
        if (kind === 'cardify') {
          right.parentElement!.classList.add('cardify');
          const panel = document.createElement('div');
          panel.className = 'cardify__right';
          right.append(panel);
          panel.append(clone('reactions'), clone('row'));
        } else right.append(clone('row'), clone('reactions'));
        for (const icon of area.querySelectorAll('.reaction__icon')) icon.textContent = '*';
        document.dispatchEvent(new CustomEvent('full', { detail: { type: 'complite', body: area, data: { movie } } }));
      }
    }, { size, kind });
    const target = page.locator(kind === 'poster' ? '.card__view' : '.activity');
    await expect(target.locator(kind === 'poster' ? '.lampa-poster-ratings' : kind === 'feed' ? '.lpr-feed-score' : '.lpr-detail-score').first()).toBeVisible();
    if (kind !== 'poster') {
      await expect(target.locator('.lpr-feed-score,.lpr-detail-score')).toHaveText(['7.5IMDB', '7.8KP', '8.2TMDB']);
    }
    await expect(target).toHaveScreenshot(kind + '-' + size + '.png');
  });
}
