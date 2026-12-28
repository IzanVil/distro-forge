import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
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

type Draft = {
  name: string;
  base: { release: string };
  packages: { add: string[] };
  firstBoot: { scripts: { name: string; content: string }[] };
};

const recipeBuffer = (patch: (bp: Draft) => void = () => undefined) => {
  const bp = JSON.parse(serializeRecipe(defaultBlueprint())) as Draft;
  bp.name = 'Imported Lab';
  patch(bp);
  return {
    name: 'recipe.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(bp)),
  };
};

test('importing a recipe fills the wizard with its design', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/base');
  await page.setInputFiles(
    'input[type="file"]',
    recipeBuffer((bp) => {
      bp.base.release = 'bookworm';
    }),
  );
  await expect(
    page.getByText(en.recipe.import.loaded.replace('{{name}}', 'Imported Lab')),
  ).toBeVisible();
  await expect(page.locator('.nameplate-name')).toHaveText('Imported Lab');
  await expect(page.locator('.nameplate-meta')).toContainText('bookworm');
});

test('a recipe with errors loads nothing and lists them', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/base');
  await page.setInputFiles(
    'input[type="file"]',
    recipeBuffer((bp) => {
      bp.name = '';
    }),
  );
  await expect(page.getByText(en.recipe.import.errors.invalid)).toBeVisible();
  await expect(page.getByText(en.fieldErrors.nameRequired)).toBeVisible();
  await expect(page.locator('.nameplate-name')).not.toHaveText('Imported Lab');
});

test('a recipe with first-boot scripts says so and opens the Scripts step', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/base');
  await page.setInputFiles(
    'input[type="file"]',
    recipeBuffer((bp) => {
      bp.firstBoot.scripts.push({ name: 'hello', content: 'echo hi\n' });
    }),
  );
  await expect(
    page.getByText(
      en.recipe.import.scripts_one.replace('{{count}}', '1').replace('{{names}}', 'hello'),
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: en.recipe.import.openScripts }).click();
  await expect(page).toHaveURL(/#\/step\/scripts$/);
});

test('a recipe that names a package Debian does not have loads and is then flagged', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/#/step/base');
  await page.setInputFiles(
    'input[type="file"]',
    recipeBuffer((bp) => {
      bp.packages.add.push('htopp');
    }),
  );
  await expect(
    page.getByText(en.recipe.import.loaded.replace('{{name}}', 'Imported Lab')),
  ).toBeVisible();
  await page.goto('/#/step/packages');
  await expect(
    page.getByText('Package "htopp" does not exist in Debian trixie (main, non-free-firmware)'),
  ).toBeVisible();
});

test('a file dropped on the import box is imported', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/base');
  const content = recipeBuffer().buffer.toString();
  const dataTransfer = await page.evaluateHandle((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], 'recipe.json', { type: 'application/json' }));
    return transfer;
  }, content);
  await page
    .getByRole('region', { name: en.recipe.import.title })
    .dispatchEvent('drop', { dataTransfer });
  await expect(page.locator('.nameplate-name')).toHaveText('Imported Lab');
});

test('an ignored setting with a very long name does not widen the page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await mockApi(page);
  await page.goto('/#/step/base');
  await page.setInputFiles(
    'input[type="file"]',
    recipeBuffer((bp) => Object.assign(bp, { ['x'.repeat(4000)]: 1 })),
  );
  await expect(page.locator('.recipe-import .notice')).toContainText('xxx');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
});

test('the import box stays highlighted while a file moves over what it contains', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/#/step/base');
  const box = page.getByRole('region', { name: en.recipe.import.title });
  await expect(box).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const area = await box.boundingBox();
  if (area === null) throw new Error('the import box is not on the page');
  await box.evaluate((el) => {
    const changes: boolean[] = [];
    Object.assign(window, { changes });
    new MutationObserver(() => changes.push(el.hasAttribute('data-dragging'))).observe(el, {
      attributeFilter: ['data-dragging'],
    });
  });
  const session = await page.context().newCDPSession(page);
  const move = (type: 'dragEnter' | 'dragOver', y: number) =>
    session.send('Input.dispatchDragEvent', {
      type,
      x: area.x + 60,
      y,
      data: { items: [], files: [fileURLToPath(import.meta.url)], dragOperationsMask: 1 },
    });
  await move('dragEnter', area.y + 3);
  for (let y = 3; y < area.height - 3; y += 3) await move('dragOver', area.y + y);
  await expect(box).toHaveAttribute('data-dragging', '');
  await move('dragOver', area.y - 40);
  await expect(box).not.toHaveAttribute('data-dragging');
  expect(await page.evaluate(() => (window as unknown as { changes: boolean[] }).changes)).toEqual([
    true,
    false,
  ]);
});

test('in Spanish, importing a recipe reads in Spanish', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('distro-forge.language', 'es'));
  await mockApi(page);
  await page.goto('/#/step/base');
  await expect(page.getByRole('button', { name: es.recipe.import.button })).toBeVisible();
  await page.setInputFiles('input[type="file"]', recipeBuffer());
  await expect(
    page.getByText(es.recipe.import.loaded.replace('{{name}}', 'Imported Lab')),
  ).toBeVisible();
});
