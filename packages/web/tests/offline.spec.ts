import { expect, type Page, test } from '@playwright/test';
import en from '../src/locales/en.json' with { type: 'json' };
import { mockApi } from './mock-api';

async function apiDownBehindProxy(page: Page, path: RegExp) {
  await page.route(path, (route) =>
    route.fulfill({ status: 502, contentType: 'text/plain', body: '' }),
  );
}

test('the system check says the server cannot be reached when the dev proxy answers 502', async ({
  page,
}) => {
  await mockApi(page);
  await apiDownBehindProxy(page, /\/api\/doctor$/);
  await page.goto('/#/doctor');
  await expect(page.getByRole('main').getByText(en.errors.offline)).toBeVisible();
  await expect(page.getByRole('main').getByText(en.doctor.chip.failed)).toHaveCount(0);
});

test('the package search says the server cannot be reached when the dev proxy answers 502', async ({
  page,
}) => {
  await mockApi(page);
  await apiDownBehindProxy(page, /\/api\/packages\?/);
  await page.goto('/#/step/packages');
  await page.getByRole('combobox', { name: en.packages.add.search }).fill('htop');
  await expect(page.getByText(en.errors.offline)).toBeVisible();
  await expect(page.getByText(en.packages.search.unavailable)).toHaveCount(0);
});

test('the preview says the server cannot be reached when the dev proxy answers 502', async ({
  page,
}) => {
  await mockApi(page);
  await apiDownBehindProxy(page, /\/api\/blueprint\/preview$/);
  await page.goto('/#/step/desktop');
  const preview = page.getByRole('region', { name: en.preview.title });
  await expect(preview.getByText(en.errors.offline)).toBeVisible();
  await expect(preview.getByText(en.preview.failed)).toHaveCount(0);
});

test('Build ISO says the server cannot be reached when the dev proxy answers 502', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/#/step/review');
  await apiDownBehindProxy(page, /\/api\/builds$/);
  await page.getByRole('button', { name: en.review.build }).click();
  await expect(page.getByText(en.errors.offline)).toBeVisible();
});
