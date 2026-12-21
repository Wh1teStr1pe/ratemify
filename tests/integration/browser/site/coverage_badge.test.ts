import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overview } from '../../../../scripts/coverage/overview';
import { closeBrowser, launchBrowser } from '../../../fixtures/browser/browser';

test('compact coverage badges keep the measured percentage inside its own background', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    const counts = { covered: 1, total: 1 };
    const tools = { lines: counts, statements: counts, functions: counts, branches: counts };
    for (const [covered, value] of [[9999, '100%'], [9998, '99.99%']] as const) {
      const plugin = { ...tools, lines: { covered, total: 9999 } };
      const { svg } = overview({ plugin, tools });
      await page.setContent(svg);
      const badge = page.getByRole('img', { name: 'Line coverage: ' + value, exact: true });
      const result = await badge.evaluate(element => {
        const bounds = element.querySelector('path')!.getBoundingClientRect();
        const text = element.querySelectorAll('text')[1]!.getBoundingClientRect();
        return { left: text.left - bounds.left, right: bounds.right - text.right };
      });
      assert.ok(result.left >= 2 && result.right >= 2, value + ' needs padding on both sides');
    }
  } finally { await closeBrowser(browser); }
});
