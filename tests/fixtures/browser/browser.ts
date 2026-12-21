import { record } from '../../../scripts/coverage/record';
import { chromium, type Browser, type Page } from '@playwright/test';

// Keep the Chromium callback independent of the Bun instrumentation runtime.
async function collectPage(page: Page) {
  if (!process.env.RATINGS_COUNTERS || page.isClosed()) return;
  const counters = await page.evaluate(() => {
    type Counters = Record<string, {hash: string; s: unknown; f: unknown; b: unknown}>;
    const data = (globalThis as typeof globalThis & { __coverage__?: Counters }).__coverage__;
    if (data) return Object.fromEntries(Object.entries(data).map(([name, {hash, s, f, b}]) => [name, {hash, s, f, b}]));
  });
  record('web', counters);
}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Chromium did not respond within ' + ms + ' ms')), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

// Chromium sometimes never finishes a cold start on a busy machine, and Playwright's own
// timeout does not always fire under Bun. Each attempt gets a deadline of its own, and a
// stuck attempt is closed if it ever finishes.
export async function launchBrowser(attempts = 3, deadlineMs = 8_000): Promise<Browser> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const override = process.env.RATINGS_BROWSER;
    const launching = chromium.launch(override ? { executablePath: override } : {});
    try {
      const browser = await withDeadline(launching, deadlineMs);
      if (process.env.RATINGS_COUNTERS) instrumentPages(browser);
      return browser;
    } catch (error) {
      lastError = error;
      void launching.then(browser => browser.close(), () => {});
    }
  }
  throw lastError;
}

export async function closeBrowser(browser: Browser | undefined) {
  if (browser) for (const context of browser.contexts()) for (const page of context.pages()) await collectPage(page);
  if (browser) await withDeadline(browser.close(), 8_000).catch(() => {});
}

// A navigation destroys the old page's counters. Flush before closing or reloading.
function instrumentPages(browser: Browser) {
  const create = browser.newPage.bind(browser);
  browser.newPage = async options => {
    const page = await create(options);
    const close = page.close.bind(page), reload = page.reload.bind(page);
    page.close = async options => { await collectPage(page); return close(options); };
    page.reload = async options => { await collectPage(page); return reload(options); };
    return page;
  };
}

// A suite owns one process. Each newPage creates a fresh context and each test closes its pages.
export function createPageSession(start: () => Promise<Browser> = launchBrowser) {
  let browser: Browser | undefined;
  const pages = new Set<Page>();
  async function newPage(options?: Parameters<Browser['newPage']>[0]): Promise<Page> {
    browser ??= await start();
    let page: Page;
    try {
      page = await browser.newPage(options);
    } catch (error) {
      // Only a lost transport before the first page can be replaced without replaying test actions.
      if (pages.size || browser.isConnected()) throw error;
      browser = await start();
      page = await browser.newPage(options);
    }
    pages.add(page);
    return page;
  }
  async function closePages() {
    const current = [...pages];
    pages.clear();
    await Promise.all(current.map(async page => { if (!page.isClosed()) await page.close(); }));
  }
  async function dispose() {
    try { await closePages(); } finally { await closeBrowser(browser); }
  }
  return { newPage, closePages, dispose };
}
