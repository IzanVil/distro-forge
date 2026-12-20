import { expect, test } from '@playwright/test';
import en from '../src/locales/en.json' with { type: 'json' };
import es from '../src/locales/es.json' with { type: 'json' };
import { draft, mockApi, seedDraft } from './mock-api';

const HOSTNAME_MESSAGE =
  'Use lowercase letters, digits and hyphens, dot-separated, up to 63 characters';

test('choosing KDE sends environment "kde" in the preview request and shows its package list', async ({
  page,
}) => {
  const api = await mockApi(page);
  await seedDraft(
    page,
    draft((bp) => {
      bp.desktop = { environment: 'gnome', displayManager: 'gdm3' };
    }),
  );
  await page.goto('/#/step/desktop');
  await expect.poll(() => api.previews.at(-1)?.desktop.environment).toBe('gnome');

  await page.getByRole('radio', { name: new RegExp(en.desktop.environments.kde.name) }).check();

  await expect
    .poll(() => api.previews.at(-1)?.desktop)
    .toEqual({ environment: 'kde', displayManager: 'sddm' });
  const preview = page.getByRole('region', { name: en.preview.title });
  await expect(preview.getByRole('button', { name: /desktop\.list\.chroot/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(preview.locator('pre')).toContainText('task-kde-desktop');
});

test('the wizard warns that a reload loses the changes when the browser keeps no site data', async ({
  page,
}) => {
  await mockApi(page);
  await page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => null }),
  );
  await page.goto('/#/step/system');
  await page.getByLabel(en.system.hostname.label).fill('mi-pc');
  await expect(page.getByRole('status').filter({ hasText: en.wizard.draftNotKept })).toBeVisible();
});

test('the wizard shows no storage warning while the browser keeps the draft', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/system');
  await page.getByLabel(en.system.hostname.label).fill('mi-pc');
  await expect(page.getByLabel(en.system.hostname.label)).toHaveValue('mi-pc');
  await expect(page.getByText(en.wizard.draftNotKept)).toHaveCount(0);
});

test('a change made in another tab reaches this one, so saving here does not undo it', async ({
  page,
  context,
}) => {
  await mockApi(page);
  const other = await context.newPage();
  await mockApi(other);
  await page.goto('/#/step/system');
  await other.goto('/#/step/system');

  await other.getByLabel(en.system.hostname.label).fill('from-other-tab');
  await expect(page.getByLabel(en.system.hostname.label)).toHaveValue('from-other-tab');

  await page.getByLabel(en.system.liveUser.label).fill('here');
  await expect(other.getByLabel(en.system.liveUser.label)).toHaveValue('here');
  const saved = JSON.parse(
    (await page.evaluate(() => localStorage.getItem('distro-forge.draft'))) ?? '{}',
  );
  expect(saved.system).toMatchObject({ hostname: 'from-other-tab', liveUser: 'here' });
});

test('an invalid hostname shows the server message under that field', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/system');
  const hostname = page.getByLabel(en.system.hostname.label);

  await hostname.fill('Bad Host');

  await expect(hostname).toHaveAttribute('aria-invalid', 'true');
  await expect(hostname).toHaveAccessibleDescription(new RegExp(HOSTNAME_MESSAGE));
  await expect(page.getByText(HOSTNAME_MESSAGE)).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: en.wizard.steps })
      .getByRole('link', { name: new RegExp(en.wizard.hasErrors) }),
  ).toHaveCount(1);

  await hostname.fill('forge-lab');
  await expect(hostname).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(HOSTNAME_MESSAGE)).toHaveCount(0);
});

test('the preview waits until typing stops and follows the step being edited', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto('/#/step/system');
  const preview = page.getByRole('region', { name: en.preview.title });
  await expect(preview.getByRole('button', { name: /auto\/config/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(() => api.previews.length).toBeGreaterThan(0);
  const before = api.previews.length;

  const hostname = page.getByLabel(en.system.hostname.label);
  await hostname.focus();
  await hostname.press('End');
  await hostname.pressSequentially('-lab', { delay: 40 });

  await expect(preview.locator('pre')).toContainText('hostname=forge-lab');
  expect(api.previews.length - before).toBe(1);
});

test('a package found in the search is added as a chip and removed with its cross', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto('/#/step/packages');
  const search = page.getByRole('combobox', { name: en.packages.add.search });

  await search.fill('htop');
  await page.getByRole('option', { name: /^htop\s/ }).click();

  const chips = page.getByRole('list', { name: en.packages.add.list });
  await expect(chips.getByText('htop', { exact: true })).toBeVisible();
  await expect.poll(() => api.validations.at(-1)?.packages.add).toEqual(['htop']);

  await chips
    .getByRole('button', { name: en.packages.chipRemove.replace('{{name}}', 'htop') })
    .click();

  await expect(chips.getByText('htop', { exact: true })).toHaveCount(0);
  await expect(page.getByText(en.packages.add.empty)).toBeVisible();
  await expect.poll(() => api.validations.at(-1)?.packages.add).toEqual([]);
});

test('both package searches look in the release chosen in the Base step', async ({ page }) => {
  const api = await mockApi(page);
  await seedDraft(
    page,
    draft((bp) => (bp.base.release = 'forky')),
  );
  await page.goto('/#/step/packages');
  await page.getByRole('combobox', { name: en.packages.add.search }).fill('htop');
  await expect(page.getByRole('option', { name: /^htop\s/ })).toBeVisible();
  expect(api.searches.at(-1)).toEqual({ q: 'htop', release: 'forky', nonFreeFirmware: 'true' });
  await page.getByRole('combobox', { name: en.packages.remove.search }).fill('nano');
  await expect(page.getByRole('option', { name: /^nano\s/ })).toBeVisible();
  expect(api.searches.at(-1)).toEqual({ q: 'nano', release: 'forky', nonFreeFirmware: 'true' });
});

test('keyboard: arrows pick a result and Enter adds it', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/packages');
  const search = page.getByRole('combobox', { name: en.packages.add.search });
  await search.fill('vi');
  await expect(page.getByRole('option').first()).toBeVisible();
  await search.press('ArrowDown');
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', /.+/);
  const active = await search.getAttribute('aria-activedescendant');
  const name = (await page.locator(`[id="${active}"]`).getAttribute('data-name')) ?? '';
  await search.press('Enter');
  await expect(
    page.getByRole('list', { name: en.packages.add.list }).getByText(name, { exact: true }),
  ).toBeVisible();
  await expect(search).toHaveValue('');
});

test('a package that does not exist is flagged with the server message', async ({ page }) => {
  await mockApi(page);
  await page.goto('/#/step/packages');
  const search = page.getByRole('combobox', { name: en.packages.add.search });

  await search.fill('htopp');
  await page
    .getByRole('option', { name: en.packages.search.addAnyway.replace('{{name}}', 'htopp') })
    .click();

  await expect(
    page.getByText('Package "htopp" does not exist in Debian trixie (main, non-free-firmware)'),
  ).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: en.wizard.steps })
      .getByRole('link', { name: new RegExp(`${en.steps.packages.nav}.*${en.wizard.hasErrors}`) }),
  ).toBeVisible();
});

test('in Spanish, field errors are shown in Spanish', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('distro-forge.language', 'es'));
  await mockApi(page);
  await page.goto('/#/step/system');
  const hostname = page.getByLabel(es.system.hostname.label);
  await hostname.fill('Bad Host');
  await expect(
    page.getByText('Usa minúsculas, dígitos y guiones, separados por puntos, hasta 63 caracteres'),
  ).toBeVisible();
  await expect(page.getByText(HOSTNAME_MESSAGE)).toHaveCount(0);
  await hostname.fill('forge');
  await expect(hostname).not.toHaveAttribute('aria-invalid', 'true');

  await page.goto('/#/step/packages');
  await page.getByRole('combobox', { name: es.packages.add.search }).fill('htopp');
  await page
    .getByRole('option', { name: es.packages.search.addAnyway.replace('{{name}}', 'htopp') })
    .click();
  await expect(
    page.getByText('El paquete "htopp" no existe en Debian trixie (main, non-free-firmware)'),
  ).toBeVisible();
});

test('the same package in add and remove shows the error on the Packages step', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/#/step/packages');

  await page.getByRole('combobox', { name: en.packages.add.search }).fill('htop');
  await page.getByRole('option', { name: /^htop\s/ }).click();
  await page.getByRole('combobox', { name: en.packages.remove.search }).fill('htop');
  await page.getByRole('option', { name: /^htop\s/ }).click();

  await expect(page.getByText('Package "htop" cannot be both added and removed')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.steps.packages.title);
});

test('choosing no desktop leaves only the console option and hides appearance settings', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto('/#/step/desktop');
  await page.getByRole('radio', { name: new RegExp(en.desktop.environments.none.name) }).check();
  await expect
    .poll(() => api.previews.at(-1)?.desktop)
    .toEqual({ environment: 'none', displayManager: 'none' });
  await expect(
    page.getByRole('radio', { name: new RegExp(en.desktop.managers.sddm.name) }),
  ).toBeDisabled();

  await page.goto('/#/step/appearance');
  await expect(page.getByText(en.appearance.none.title)).toBeVisible();
  await expect(page.getByLabel(en.appearance.theme.label)).toHaveCount(0);
});

test('switching desktop moves untouched appearance settings to the new desktop defaults', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto('/#/step/desktop');
  await page.getByRole('radio', { name: new RegExp(en.desktop.environments.gnome.name) }).check();
  await expect.poll(() => api.previews.at(-1)?.appearance.theme).toBe('Adwaita');
  expect(api.previews.at(-1)?.desktop.displayManager).toBe('gdm3');
});

test('first-boot scripts can be added, reordered and deleted', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto('/#/step/scripts');
  await expect(page.getByText(en.scripts.empty.title)).toBeVisible();

  await page.getByRole('button', { name: en.scripts.add }).click();
  await page.getByRole('button', { name: en.scripts.add }).click();
  const names = page.getByLabel(en.scripts.name.label);
  await names.nth(0).fill('first');
  await names.nth(1).fill('second');
  await page.getByLabel(en.scripts.content.label).nth(1).fill('echo second');

  await page.getByRole('button', { name: en.scripts.moveUp.replace('{{name}}', 'second') }).click();
  await expect
    .poll(() => api.validations.at(-1)?.firstBoot.scripts.map((s) => s.name))
    .toEqual(['second', 'first']);

  await page.getByRole('button', { name: en.scripts.delete.replace('{{name}}', 'first') }).click();
  await expect
    .poll(() => api.validations.at(-1)?.firstBoot.scripts)
    .toEqual([{ name: 'second', content: 'echo second' }]);
});

test('the scripts step warns that a script is readable inside the ISO, so it must hold no secrets', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/#/step/scripts');
  await page.getByRole('button', { name: en.scripts.add }).click();
  await expect(page.getByText(en.scripts.private)).toBeVisible();
});

test('the file list scrolls to the file the current step changes', async ({ page }) => {
  await mockApi(page);
  await seedDraft(
    page,
    draft((bp) => {
      bp.packages.add = ['htop'];
      bp.firstBoot.scripts = [{ name: 'hello', content: 'echo hello' }];
    }),
  );
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto('/#/step/packages');
  const preview = page.getByRole('region', { name: en.preview.title });
  const focused = preview.getByRole('button', { name: /forge\.list\.chroot/ });
  await expect(focused).toHaveAttribute('aria-pressed', 'true');
  await expect(focused).toBeInViewport({ ratio: 1 });
});

test('an invalid draft asks for the highlighted fields before showing any file', async ({
  page,
}) => {
  await mockApi(page);
  await seedDraft(
    page,
    draft((bp) => {
      bp.system.hostname = 'Bad Host';
    }),
  );
  await page.goto('/#/step/system');
  const preview = page.getByRole('region', { name: en.preview.title });
  await expect(preview.getByText(en.preview.invalid)).toBeVisible();
  await expect(preview.getByText(en.preview.failed)).toHaveCount(0);
});

test('an appearance name Distro Forge has no package for says that its package has to be added by hand', async ({
  page,
}) => {
  await mockApi(page);
  await page.goto('/#/step/appearance');
  const icons = page.getByLabel(en.appearance.icons.label);
  await expect(icons).toHaveAccessibleDescription(en.appearance.icons.hint);
  await icons.fill('Papirus');
  await expect(icons).toHaveAccessibleDescription(
    `${en.appearance.icons.hint} ${en.appearance.custom}`,
  );
  await icons.fill('breeze');
  await expect(icons).toHaveAccessibleDescription(en.appearance.icons.hint);
  await icons.fill('Adwaita');
  await expect(icons).toHaveAccessibleDescription(en.appearance.icons.hint);
});

test('non-free firmware is included by default, can be left out in the Base step, and the review says which', async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto('/#/step/base');
  const firmware = page.getByRole('checkbox', { name: en.base.firmware.label });
  await expect(firmware).toBeChecked();
  await firmware.uncheck();
  await expect.poll(() => api.previews.at(-1)?.base.nonFreeFirmware).toBe(false);
  await page.goto('/#/step/review');
  await expect(page.locator('dt', { hasText: en.review.rows.firmware }).locator('+ dd')).toHaveText(
    en.review.firmware.excluded,
  );
});

test('the package search looks in non-free-firmware only while the image includes it', async ({
  page,
}) => {
  const api = await mockApi(page);
  await seedDraft(
    page,
    draft((bp) => (bp.base.nonFreeFirmware = false)),
  );
  await page.goto('/#/step/packages');
  await page.getByRole('combobox', { name: en.packages.add.search }).fill('htop');
  await expect(page.getByRole('option', { name: /^htop\s/ })).toBeVisible();
  expect(api.searches.at(-1)).toEqual({ q: 'htop', release: 'trixie', nonFreeFirmware: null });
  await page.goto('/#/step/base');
  await page.getByRole('checkbox', { name: en.base.firmware.label }).check();
  await page.goto('/#/step/packages');
  await page.getByRole('combobox', { name: en.packages.add.search }).fill('htop');
  await expect(page.getByRole('option', { name: /^htop\s/ })).toBeVisible();
  expect(api.searches.at(-1)).toEqual({ q: 'htop', release: 'trixie', nonFreeFirmware: 'true' });
});
