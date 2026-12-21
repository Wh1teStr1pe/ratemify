import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from '@playwright/test';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';
import { cards, setup } from '../../../fixtures/browser/cub_browser';

function snapshot(page: Page) {
  return page.evaluate(() => {
    const host = window as Window & { ratemifyMetrics?: () => Record<string, number> };
    const stats = host.ratemifyMetrics?.();
    return { stats, frozen: !!stats && Object.isFrozen(stats) };
  });
}

test('debug snapshots count physical work and hits without URLs, titles, payloads or credentials', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.route('https://lampa.test/**', route => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
    await page.goto('https://lampa.test/');
    await setup(page, 'normal');
    await cards(page, [42, 42]);
    await cards(page, [42]);
    const { stats, frozen } = await snapshot(page);
    assert.ok(stats, 'the local diagnostic reader is missing');
    assert.equal(frozen, true);
    assert.equal(stats.directAttempts, 1);
    assert.equal(stats.withScores, 1);
    assert.ok((stats.memoryHits ?? 0) > 0);
    assert.ok((stats.firstScoreSamples ?? 0) >= 2);
    assert.ok(Object.values(stats).every(value => Number.isFinite(value) && value >= 0));
    assert.doesNotMatch(JSON.stringify(Object.keys(stats)), /42|http|fixture|movie/);
    await page.close();

    const next = await browser.newPage();
    // Exercise the bridge on this second context without another cold browser launch.
    const expected = process.env.__STRYKER_ACTIVE_MUTANT__ ?? '42';
    await setup(next, 'blocked', expected);
    const active = await next.evaluate(() => (window as Window & { __stryker__?: { activeMutant?: string } }).__stryker__?.activeMutant);
    assert.equal(active, expected);
    await cards(next, [42]);
    const second = (await snapshot(next)).stats;
    assert.equal(second?.directAttempts, 1);
    assert.equal(second?.nativeAttempts, 1);
    assert.equal(second?.fallbacks, 1);
    await next.clock.runFor(31_000);
    await cards(next, [43]);
    assert.equal((await snapshot(next)).stats?.routeProbes, 1);
    await next.close();

    const limited = await browser.newPage();
    await setup(limited, 'normal');
    await limited.evaluate(() => {
      let count = 0;
      window.fetch = async () => ++count === 1
        ? new Response(null, { status: 429, headers: { 'Retry-After': '2' } })
        : Response.json({ id: 8, imdb_rating: 9 });
    });
    await cards(limited, [8]);
    await limited.clock.runFor(2500);
    const recovered = (await snapshot(limited)).stats;
    assert.equal(recovered?.rateLimited, 1);
    assert.equal(recovered?.sourceProbes, 1);
    assert.deepEqual(await limited.locator('.lampa-poster-ratings').allTextContents(), ['IMDb 9.0']);
  } finally { await closeBrowser(browser); }
});
