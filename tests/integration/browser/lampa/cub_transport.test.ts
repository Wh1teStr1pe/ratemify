import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Browser } from '@playwright/test';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';
import { cards, setup } from '../../../fixtures/browser/cub_browser';

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

test('two discarded stalled requests release both slots for the next visible posters before timeout', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'stall');
    await cards(page, [1, 2]);
    await cards(page, [3, 4]);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2', 'abort 1', 'abort 2', 'direct 3', 'direct 4']);
    await page.evaluate(() => document.dispatchEvent(new Event('late')));
    assert.deepEqual(await page.locator('.lampa-poster-ratings').allTextContents(), ['IMDb 8.0', 'IMDb 8.0']);
    await cards(page, [1]);
    assert.equal((await calls()).filter(c => c === 'direct 1').length, 2, 'No backoff or stale cache after cancellation');
  } finally { await page.close(); }
});

for (const mode of ['normal', 'proxy', 'legacy', 'blocked', 'badProxy', 'http', 'malformed'] as const) {
  test('automatic CUB routing on two consecutive titles: ' + mode, async () => {
    const page = await browser.newPage();
    try {
      const calls = await setup(page, mode);
      await cards(page, [1]);
      await cards(page, [2]);
      const direct = ['normal', 'http', 'malformed'].includes(mode);
      const expected = mode === 'http' ? ['direct 1'] : direct ? ['direct 1', 'direct 2'] : ['host 1', 'host 2'];
      if (mode === 'blocked') expected.unshift('direct 1');
      assert.deepEqual(await calls(), expected);
      assert.deepEqual(await page.locator('.lampa-poster-ratings').allTextContents(),
        mode === 'http' || mode === 'malformed' ? [] : [direct ? 'IMDb 8.0' : 'IMDb 7.0']);
    } finally { await page.close(); }
  });
}
