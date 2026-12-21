import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchBrowser, closeBrowser } from '../../../fixtures/browser/browser';
import { automaticTransport } from '../../../../src/infrastructure/external/cub/automatic_transport';
import { Throttled } from '../../../../src/infrastructure/external/cub/retry_after';

const batches = Number(process.env.ENDURANCE_BATCHES ?? 200);
assert.ok(Number.isInteger(batches) && batches > 0);
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.setContent(readFileSync('tests/fixtures/browser/detail_page.html', 'utf8'));
  const session = await page.context().newCDPSession(page);
  const counters = await page.evaluateHandle(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    Object.assign(window.Lampa!, {
      Storage: { field: (name: string) => name === 'tmdb_proxy_api' ? '' : name === 'tmdb_lang' ? 'en' : true },
      Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
    });
    const data = { active: 0, peak: 0, cancelled: 0, started: 0 };
    window.fetch = async (input, options) => {
      const id = Number(new URL((input instanceof Request ? input.url : input.toString())).pathname.split('/').pop());
      data.peak = Math.max(data.peak, ++data.active);
      data.started++;
      return new Promise<Response>((resolve, reject) => {
        const signal = options!.signal!;
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', abort);
          data.active--;
          resolve(Response.json({ id, imdb_rating: 8.5, kp_rating: 7.1 }));
        }, 30);
        function abort() {
          clearTimeout(timer);
          data.active--;
          data.cancelled++;
          reject(new DOMException('Stopped', 'AbortError'));
        }
        signal.addEventListener('abort', abort, { once: true });
      });
    };
    return data;
  });
  await page.addScriptTag({ path: 'ratemify.js' });
  let baseline = 0;
  for (let batch = 0; batch < batches; batch++) {
    await page.evaluate(async batch => {
      const area = document.querySelector('.activity')!;
      const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
      for (let i = 0; i < 500; i++) {
        const row = Object.assign(document.createElement('div'), { className: 'items-line' });
        const results = Array.from({ length: 10 }, (_, k) => ({ id: 1 + (batch * 500 + i) * 10 + k, vote_average: 7 }));
        if (i % 10 === 0) results[0]!.id = 42;
        row.replaceChildren(...results.map(card_data => {
          const card = Object.assign(document.createElement('div'), { className: 'card', card_data });
          card.innerHTML = '<div class="card__view" style="height:25px"></div>';
          return card;
        }));
        area.replaceChildren(row);
        document.dispatchEvent(new CustomEvent('line', { detail: { type: 'toggle', line: { html: row }, data: { results } } }));
        if (i % 100 === 99) document.dispatchEvent(new Event('clear-cache'));
        await wait(i % 20 === 0 ? 36 : 4);
      }
      area.replaceChildren();
      await wait(350);
    }, batch);
    await session.send('HeapProfiler.collectGarbage');
    const heap = await session.send('Runtime.getHeapUsage');
    const dom = await session.send('Memory.getDOMCounters');
    const stats = await counters.jsonValue();
    console.log(JSON.stringify({ rows: (batch + 1) * 500, ...stats, ...dom, bytes: heap.usedSize }));
    assert.equal(stats.active, 0);
    assert.ok(stats.peak <= 2 && stats.cancelled >= (batch + 1) * 50);
    assert.deepEqual(errors, []);
    if (batch === 1) baseline = heap.usedSize;
    if (baseline) assert.ok(heap.usedSize < baseline * 2, 'Sustained heap growth');
  }
  await session.detach();
} finally { await closeBrowser(browser); }

// Isolate service cooldowns so a slow server is never contacted or burdened.
for (let i = 0; i < batches * 5; i++) {
  let starts = 0;
  const request = automaticTransport({ direct: undefined, useHost: () => true, fallback() {},
    native: async () => { starts++; throw new Throttled(10000); } });
  await assert.rejects(request('fixture'), { kind: 'rate_limited' });
  await assert.rejects(request('next', stop => { stop(); return () => {}; }), { kind: 'cancelled' });
  assert.equal(starts, 1);
}
