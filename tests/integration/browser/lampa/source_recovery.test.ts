import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { Browser, Page } from '@playwright/test';
import { launchBrowser, closeBrowser } from '../../../fixtures/browser/browser';
import { setup, cards } from '../../../fixtures/browser/cub_browser';

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await closeBrowser(browser); });

async function probes(page: Page) {
  return page.evaluate(() => {
    const metrics = (window as Window & { lampaPosterRatingsMetrics?(): Record<string, number> }).lampaPosterRatingsMetrics?.() ?? {};
    return [metrics.sourceProbes ?? 0, metrics.routeProbes ?? 0, metrics.prefetchProbes ?? 0];
  });
}

test('a 429 pauses other titles, then admits one probe without a per-film penalty', async () => {
  const page = await browser.newPage();
  try {
    await setup(page, 'normal');
    const requests = await page.evaluateHandle(() => {
      const ids: number[] = [];
      window.fetch = async input => {
        const id = Number((input instanceof Request ? input.url : input.toString()).split('?')[0]!.split('/').pop());
        ids.push(id);
        if (ids.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '3' } });
        if (ids.length === 2) await new Promise(resolve => document.addEventListener('answer', resolve, { once: true }));
        return Response.json({ id, imdb_rating: 8 });
      };
      return ids;
    });
    await cards(page, [1]);
    await cards(page, [2, 3, 4]);
    await page.clock.runFor(1900);
    assert.deepEqual(await requests.jsonValue(), [1]);
    await page.clock.runFor(1200);
    assert.deepEqual(await requests.jsonValue(), [1, 2]);
    await page.evaluate(() => document.dispatchEvent(new Event('answer')));
    await page.clock.runFor(500);
    assert.deepEqual(await requests.jsonValue(), [1, 2, 3, 4]);
    assert.deepEqual(await probes(page), [1, 0, 0]);
    await cards(page, [1]);
    assert.deepEqual(await requests.jsonValue(), [1, 2, 3, 4, 1]);
  } finally { await page.close(); }
});

test('a temporary direct failure recovers after a cooldown without changing proxy preferences', async () => {
  const page = await browser.newPage();
  try {
    const host = await setup(page, 'blocked');
    await cards(page, [1]);
    await cards(page, [2]);
    assert.deepEqual(await host(), ['direct 1', 'host 1', 'host 2']);
    await page.evaluate(() => {
      window.fetch = async input => Response.json({ id: Number((input instanceof Request ? input.url : input.toString()).split('?')[0]!.split('/').pop()), imdb_rating: 9 });
    });
    await page.clock.runFor(31000);
    await cards(page, [3]);
    assert.deepEqual(await probes(page), [0, 1, 0]);
    assert.deepEqual(await page.locator('.lampa-poster-ratings').allTextContents(), ['IMDb 9.0']);
    assert.deepEqual(await host(), ['direct 1', 'host 1', 'host 2']);
  } finally { await page.close(); }
});

test('leaving a throttled screen removes the pending retry and keeps the source pause', async () => {
  const page = await browser.newPage();
  try {
    const calls = await setup(page, 'http');
    await cards(page, [1]);
    await cards(page, [2]);
    await cards(page, []);
    await page.clock.runFor(65000);
    assert.deepEqual(await calls(), ['direct 1']);
    await cards(page, [2]);
    assert.deepEqual(await calls(), ['direct 1', 'direct 2']);
  } finally { await page.close(); }
});

// The Android host clips even a tall test frame to the physical screen.
// Fit all tested posters into a single viewport and measure actual starts.
async function compactGrid(page: Page) {
  await page.addStyleTag({ content: '.activity { display:grid; grid-template-columns: repeat(6,1fr) }' });
}

async function verifyBudget(page: Page) {
  const starts = await page.evaluate(() => (window as Window & typeof globalThis & { attemptTimes: number[] }).attemptTimes.slice());
  assert.ok(starts.length >= 12);
  for (const [index, time] of starts.entries()) {
    // The test observes the request just after admission. Allow one millisecond of clock rounding.
    assert.ok(12 + (time - starts[0]! + 1) / 20 >= index + 1, 'too many starts at ' + time);
  }
}

test('fast responses cannot exhaust the burst allowance and bypass the transport budget', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1200 } });
  try {
    const calls = await setup(page, 'normal');
    await compactGrid(page);
    await cards(page, Array.from({ length: 20 }, (_, i) => i + 1));
    await page.clock.runFor(950);
    await verifyBudget(page);
    assert.equal((await calls()).length, 20);
  } finally { await page.close(); }
});

test('a handoff consumes a second token and leaving cancels a wait for a token', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1200 } });
  try {
    const calls = await setup(page, 'blocked');
    await compactGrid(page);
    await cards(page, Array.from({ length: 40 }, (_, i) => i + 1));
    await page.evaluate(() => document.dispatchEvent(new Event('disable')));
    const before = await calls();
    assert.ok(before.includes('host 1') && before.length < 40, 'expected a handoff and pending work');
    await verifyBudget(page);
    await page.clock.runFor(1500);
    assert.equal((await calls()).length, before.length);
  } finally { await page.close(); }
});

test('two waiters cannot overtake one another on the same token refill boundary', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1500 } });
  try {
    const calls = await setup(page, 'normal');
    await compactGrid(page);
    await cards(page, Array.from({ length: 30 }, (_, i) => i + 1));
    await page.clock.runFor(950);
    assert.deepEqual(await calls(), Array.from({ length: 30 }, (_, i) => 'direct ' + (i + 1)));
  } finally { await page.close(); }
});

test('a lone visible poster recovers from a single 429 without leaving the screen', async () => {
  const page = await browser.newPage();
  try {
    await setup(page, 'normal');
    const attempts = await page.evaluateHandle(() => {
      const starts: number[] = [];
      window.fetch = async () => {
        starts.push(Date.now());
        if (starts.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
        return Response.json({ id: 8, imdb_rating: 9 });
      };
      return starts;
    });
    await cards(page, [8]);
    await page.clock.runFor(2500);
    const starts = await attempts.jsonValue();
    assert.equal(starts.length, 2);
    assert.ok(starts[1]! - starts[0]! >= 2000);
    assert.deepEqual(await page.locator('.lampa-poster-ratings').allTextContents(), ['IMDb 9.0']);
  } finally { await page.close(); }
});

test('sustained throttling cannot create an automatic retry loop', async () => {
  const page = await browser.newPage();
  try {
    await setup(page, 'normal');
    const count = await page.evaluateHandle(() => {
      const requests: number[] = [];
      window.fetch = async () => {
        requests.push(Date.now());
        return new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
      };
      return requests;
    });
    await cards(page, [8]);
    await page.clock.runFor(5200);
    assert.equal((await count.jsonValue()).length, 2);
  } finally { await page.close(); }
});
