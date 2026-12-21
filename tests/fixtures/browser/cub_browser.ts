import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

const fixture = readFileSync(new URL('./detail_page.html', import.meta.url), 'utf8');
const bundle = fileURLToPath(new URL('../../../ratemify.js', import.meta.url));

type Mode = 'normal' | 'blocked' | 'proxy' | 'legacy' | 'http' | 'malformed' | 'stall' | 'badProxy' | 'stalledHost';
export async function setup(page: Page, mode: Mode, activeMutant = process.env.__STRYKER_ACTIVE_MUTANT__) {
  await page.setContent(fixture);
  await page.clock.install();
  const log = await page.evaluateHandle(mode => {
    const calls: string[] = [];
    let enabled = true;
    const starts: number[] = [];
    Object.assign(window, { attemptTimes: starts });
    const idOf = (url: string) => {
      starts.push(performance.now());
      return Number(new URL(url).pathname.split('/').pop());
    };
    const host = window.Lampa!;
    Object.assign(host, {
      Storage: { field(key: string) {
        if (key === 'tmdb_proxy_api') {
          if (mode === 'badProxy') throw new Error('Settings unavailable');
          return mode === 'proxy' ? 'https://proxy.test' : '';
        }
        if (key === 'poster_ratings_enrich') return enabled;
        return key === 'tmdb_lang' ? 'ru' : true;
      } },
      Manifest: { cub_domain: 'cub.test' }, TMDB: { key: () => 'fixture' },
      Reguest: class {
        native(url: string, reply: (value: unknown) => void) {
          const id = idOf(url);
          calls.push('host ' + id);
          if ((mode === 'stall' || mode === 'stalledHost') && id <= 2) return;
          reply({ id, imdb_rating: 7 });
        }
      },
    });
    document.addEventListener('disable', () => {
      enabled = false;
      document.dispatchEvent(new CustomEvent('activity', { detail: { type: 'start' } }));
    });
    if (mode === 'legacy' || mode === 'stalledHost') Object.defineProperty(window, 'AbortController', { value: undefined });
    window.fetch = async (input, options) => {
      const id = idOf((input instanceof Request ? input.url : input.toString()));
      calls.push('direct ' + id);
      if (mode === 'blocked') throw new TypeError('CORS');
      if (mode === 'http') return new Response(null, { status: id === 1 ? 429 : 500 });
      if (mode === 'malformed') return new Response('invalid');
      if (mode === 'stall' && id <= 2) {
        options?.signal?.addEventListener('abort', () => calls.push('abort ' + id));
        // A broken browser may ignore abort and even deliver a late reply.
        await new Promise(resolve => document.addEventListener('late', resolve, { once: true }));
      }
      return Response.json({ id, imdb_rating: 8 });
    };
    return calls;
  }, mode);
  // The command runner provides the mutant ID to Bun, not the isolated page.
  if (activeMutant !== undefined) {
    await page.evaluate(id => { Object.assign(window, { __stryker__: { activeMutant: id } }); }, activeMutant);
  }
  await page.addScriptTag({ path: bundle });
  return () => log.evaluate(list => list.slice());
}

export async function cards(page: Page, ids: number[]) {
  await page.evaluate(ids => {
    document.querySelector('.activity')!.replaceChildren(...ids.map(id => {
      const card = Object.assign(document.createElement('div'), { className: 'card', card_data: { id } });
      card.innerHTML = '<div class="card__view" style="height:40px"></div>';
      return card;
    }));
  }, ids);
  await page.waitForTimeout(70);
  await page.clock.runFor(400);
}
