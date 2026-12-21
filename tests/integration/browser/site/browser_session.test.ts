import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPageSession, launchBrowser } from '../../../fixtures/browser/browser';

test('installation checks share one browser but never a page or context', async () => {
  let starts = 0;
  const session = createPageSession(async () => { starts++; return launchBrowser(); });
  try {
    const first = await session.newPage();
    const fallback = await session.newPage();
    assert.notEqual(first.context(), fallback.context());
    await session.closePages();
    assert.ok(first.isClosed() && fallback.isClosed());
    const next = await session.newPage();
    assert.notEqual(next.context(), first.context());
    assert.equal(starts, 1);
  } finally { await session.dispose(); }
});

test('a disconnect before the first installation page opens is recoverable', async () => {
  let starts = 0;
  const session = createPageSession(async () => {
    const browser = await launchBrowser();
    if (++starts === 1) await browser.close();
    return browser;
  });
  try {
    const page = await session.newPage({ viewport: { width: 320, height: 568 } });
    assert.deepEqual(page.viewportSize(), { width: 320, height: 568 });
    assert.equal(starts, 2);
  } finally { await session.dispose(); }
});

test('a repeated disconnect fails after one replacement browser', async () => {
  let starts = 0;
  const session = createPageSession(async () => {
    starts++;
    const browser = await launchBrowser();
    await browser.close();
    return browser;
  });
  try {
    await assert.rejects(session.newPage(), /closed/i);
    assert.equal(starts, 2);
  } finally { await session.dispose(); }
});

test('a page error on a live browser fails immediately', async () => {
  let starts = 0;
  const session = createPageSession(async () => {
    starts++;
    const browser = await launchBrowser();
    browser.newPage = async () => { throw Error('Invalid page options'); };
    return browser;
  });
  try {
    await assert.rejects(session.newPage(), /Invalid page options/);
    assert.equal(starts, 1);
  } finally { await session.dispose(); }
});

test('losing a browser with an open page never retries part of a scenario', async () => {
  let starts = 0;
  const session = createPageSession(async () => { starts++; return launchBrowser(); });
  try {
    const page = await session.newPage();
    await page.context().browser()!.close();
    await assert.rejects(session.newPage(), /closed/i);
    assert.equal(starts, 1);
  } finally { await session.dispose(); }
});
