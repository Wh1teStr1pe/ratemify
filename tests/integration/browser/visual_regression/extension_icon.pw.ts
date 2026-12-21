import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const fixture = readFileSync('tests/fixtures/browser/detail_page.html', 'utf8');

test('the R stays visible against both backgrounds when Lampa Glass inverts focused icons', async ({ page }) => {
  await page.setContent(fixture);
  await page.evaluate(() => {
    document.body.classList.add('glass--style');
    document.body.insertAdjacentHTML('beforeend', '<div id="ours" class="settings-folder"><div class="settings-folder__icon"></div></div>' +
      '<div id="other" class="settings-folder focus"><div class="settings-folder__icon"></div></div>');
    window.Lampa!.SettingsApi.addComponent = ({ component, icon }) => {
      const row = document.querySelector<HTMLElement>('#ours')!;
      row.dataset.component = component;
      row.querySelector('.settings-folder__icon')!.innerHTML = icon;
    };
  });
  await page.addScriptTag({ path: 'ratemify.js' });
  await page.addStyleTag({ content: `
    .settings-folder { color: white; background: black }
    .settings-folder.focus { color: black; background: white }
    .settings-folder__icon, .settings-folder__icon svg { display: block; width: 30px; height: 30px }
    body.glass--style .settings-folder.focus .settings-folder__icon { filter: invert(1) }
  ` });
  const row = page.locator('#ours');
  for (const focused of [false, true, false]) {
    await row.evaluate((el, active) => el.classList.toggle('focus', active), focused);
    // The path fill alone misses a filter applied to its parent. Inspect the composited pixels.
    const pixels = await row.locator('.settings-folder__icon').screenshot();
    const ink = await page.evaluate(async ({ png, dark }) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, 30, 30).data;
      return data.filter((value, i) => i % 4 === 0 && (dark ? value < 32 : value > 223)).length;
    }, { png: pixels.toString('base64'), dark: focused });
    expect(ink, 'Visible ink on ' + (focused ? 'focus' : 'idle')).toBeGreaterThan(140);
  }
  const other = page.locator('#other .settings-folder__icon');
  await expect(other).toHaveCSS('filter', 'invert(1)');
});
