import { expect, test } from '@playwright/test';
import en from '../src/locales/en.json' with { type: 'json' };
import es from '../src/locales/es.json' with { type: 'json' };
import { mockApi } from './mock-api';

test('the header opens the legal notices: author, GPL version 3, no warranty, the license and the source code', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/#/step/base');
  await page.getByRole('link', { name: en.about.link }).click();
  await expect(page).toHaveURL(/#\/about$/);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: en.about.title })).toBeVisible();
  await expect(main).toContainText('Copyright © 2026 Izan Vilchez Alcantara');
  await expect(main).toContainText('GNU General Public License, version 3');
  await expect(main).toContainText(en.about.warranty);
  await expect(main.getByRole('link', { name: en.about.licenseLink })).toHaveAttribute(
    'href',
    'https://www.gnu.org/licenses/gpl-3.0.html',
  );
  await expect(main.getByRole('link', { name: en.about.sourceLink })).toHaveAttribute(
    'href',
    'https://github.com/IzanVil/distro-forge',
  );
  await expect(main).toContainText(en.about.images);
  await expect(main).toContainText(en.about.trademark);
  await expect(main.getByRole('link', { name: en.about.privacyLink })).toHaveAttribute(
    'href',
    'https://github.com/IzanVil/distro-forge/blob/master/PRIVACY.md',
  );
});

test('in Spanish, the legal notices are in Spanish', async ({ page }) => {
  await mockApi(page);
  await page.addInitScript(() => window.localStorage.setItem('distro-forge.language', 'es'));
  await page.goto('/#/about');
  await expect(page.getByRole('heading', { name: es.about.title })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(es.about.warranty);
});
