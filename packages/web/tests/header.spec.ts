import { expect, test } from '@playwright/test';
import { mockApi } from './mock-api';

test.use({ viewport: { width: 320, height: 800 } });

test('the header fits on a 320 px screen', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/base');
  const overflow = await page.evaluate(() => {
    const topbar = document.querySelector('.topbar');
    return topbar === null ? 0 : topbar.scrollWidth - topbar.clientWidth;
  });
  expect(overflow).toBe(0);
});
