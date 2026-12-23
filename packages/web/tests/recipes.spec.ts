import { readFile } from 'node:fs/promises';
import { defaultBlueprint, serializeRecipe } from '@distro-forge/core';
import { expect, test } from '@playwright/test';
import en from '../src/locales/en.json' with { type: 'json' };
import es from '../src/locales/es.json' with { type: 'json' };
import { mockApi, seedDraft } from './mock-api';

const design = { ...defaultBlueprint(), name: 'Forge Lab' };

test('exporting downloads the design as a file named after it', async ({ page }) => {
  await seedDraft(page, design);
  await mockApi(page);
  await page.goto('/#/step/review');
  await expect(page.getByText(en.review.export.note)).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: en.review.export.button }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('distro-forge-forge-lab.json');
  expect(await readFile(await download.path(), 'utf8')).toBe(serializeRecipe(design));
});

test('in Spanish, the export button and its note are in Spanish', async ({ page }) => {
  await seedDraft(page, design);
  await page.addInitScript(() => window.localStorage.setItem('distro-forge.language', 'es'));
  await mockApi(page);
  await page.goto('/#/step/review');
  await expect(page.getByText(es.review.export.note)).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: es.review.export.button }).click();
  expect((await downloading).suggestedFilename()).toBe('distro-forge-forge-lab.json');
});
