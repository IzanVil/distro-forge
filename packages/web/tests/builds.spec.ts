import { defaultBlueprint } from '@distro-forge/core';
import { expect, type Page, test } from '@playwright/test';
import type { Job } from '../src/api';
import en from '../src/locales/en.json' with { type: 'json' };
import { mockApi } from './mock-api';

const RUNNING = '11111111-1111-4111-8111-111111111111';
const DONE = '22222222-2222-4222-8222-222222222222';
const FAILED = '33333333-3333-4333-8333-333333333333';

function job(
  id: string,
  name: string,
  state: Job['state'],
  createdAt: string,
  extra: Partial<Job> = {},
): Job {
  return { id, blueprint: { ...defaultBlueprint(), name }, state, createdAt, ...extra };
}

const BUILDS: Job[] = [
  job(RUNNING, 'Forge lab', 'building', '2026-11-28T10:00:00.000Z'),
  job(DONE, 'Forge desk', 'done', '2026-11-27T09:00:00.000Z', {
    isoPath: '/data/jobs/x/out/forge-desk-amd64.iso',
  }),
  job(FAILED, 'Forge broken', 'failed', '2026-11-26T08:00:00.000Z', {
    error: { phase: 'building', tail: ['E: boom'] },
  }),
];

const rows = (page: Page) =>
  page.getByRole('list', { name: en.builds.title }).getByRole('listitem');

test('the header opens the list of builds, newest first, each with its state and what can be done with it', async ({
  page,
}) => {
  await mockApi(page, { builds: BUILDS });
  await page.goto('/#/step/base');
  await page.getByRole('link', { name: en.builds.link }).click();
  await expect(page).toHaveURL(/#\/builds$/);
  await expect(page.getByRole('heading', { name: en.builds.title })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);

  const [running, done, failed] = [rows(page).nth(0), rows(page).nth(1), rows(page).nth(2)];
  await expect(running.getByRole('link', { name: 'Forge lab' })).toHaveAttribute(
    'href',
    `#/builds/${RUNNING}`,
  );
  await expect(running).toContainText(en.builds.state.building);
  await expect(running.getByRole('button', { name: en.builds.delete })).toHaveCount(0);

  await expect(done).toContainText(en.builds.state.done);
  await expect(done.getByRole('link', { name: en.builds.download })).toHaveAttribute(
    'href',
    `/api/builds/${DONE}/iso`,
  );
  await expect(done.getByRole('button', { name: en.builds.delete })).toBeVisible();

  await expect(failed).toContainText(en.builds.state.failed);
  await expect(failed.getByRole('link', { name: en.builds.download })).toHaveCount(0);
  await expect(failed.getByRole('button', { name: en.builds.delete })).toBeVisible();
});

test('deleting a build asks first, can be kept, and then removes it from the list', async ({
  page,
}) => {
  const api = await mockApi(page, { builds: BUILDS });
  await page.goto('/#/builds');
  const failed = rows(page).nth(2);
  await failed.getByRole('button', { name: en.builds.delete }).click();
  await expect(failed.getByText(en.builds.deleteQuestion)).toBeVisible();
  await failed.getByRole('button', { name: en.builds.keep }).click();
  await expect(failed.getByText(en.builds.deleteQuestion)).toHaveCount(0);
  expect(api.deletes).toEqual([]);

  await failed.getByRole('button', { name: en.builds.delete }).click();
  await failed.getByRole('button', { name: en.builds.confirmDelete }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText('Forge broken')).toHaveCount(0);
  expect(api.deletes).toEqual([FAILED]);
  await page.waitForTimeout(3500);
  await expect(rows(page)).toHaveCount(2);
});

test('the review step stops offering the last build once it is deleted', async ({ page }) => {
  await mockApi(page, { builds: BUILDS });
  await page.goto('/#/step/review');
  await page.evaluate((id) => localStorage.setItem('distro-forge.lastBuild', id), DONE);
  await page.goto('/#/builds');
  const remove = async (row: number) => {
    await rows(page).nth(row).getByRole('button', { name: en.builds.delete }).click();
    await rows(page).nth(row).getByRole('button', { name: en.builds.confirmDelete }).click();
  };
  await remove(2);
  await expect(rows(page)).toHaveCount(2);
  await page.goto('/#/step/review');
  await expect(page.getByRole('link', { name: en.review.lastBuild })).toBeVisible();
  await page.goto('/#/builds');
  await remove(1);
  await expect(rows(page)).toHaveCount(1);
  await page.goto('/#/step/review');
  await expect(page.getByRole('heading', { name: en.review.summary })).toBeVisible();
  await expect(page.getByRole('link', { name: en.review.lastBuild })).toHaveCount(0);
});

test('a build the server cannot delete stays in the list and the reason is shown', async ({
  page,
}) => {
  await mockApi(page, {
    builds: BUILDS,
    deleteError: 'Could not remove /data/jobs/x: permission denied',
  });
  await page.goto('/#/builds');
  const done = rows(page).nth(1);
  await done.getByRole('button', { name: en.builds.delete }).click();
  await done.getByRole('button', { name: en.builds.confirmDelete }).click();
  await expect(done.getByRole('alert')).toContainText(
    'Could not remove /data/jobs/x: permission denied',
  );
  await expect(rows(page)).toHaveCount(3);
});

test('with no builds yet it offers to start one in the wizard', async ({ page }) => {
  await mockApi(page, { builds: [] });
  await page.goto('/#/builds');
  await expect(page.getByText(en.builds.empty.title)).toBeVisible();
  await page.getByRole('link', { name: en.builds.empty.action }).click();
  await expect(page).toHaveURL(/#\/step\/base$/);
});

test('a running build in the list shows its new state when it finishes, without reloading', async ({
  page,
}) => {
  await mockApi(page, { builds: BUILDS });
  const finished = BUILDS.map((item) =>
    item.id === RUNNING
      ? { ...item, state: 'done' as const, isoPath: '/data/jobs/y/out/forge-lab-amd64.iso' }
      : item,
  );
  let done = false;
  await page.route('**/api/builds', (route) => route.fulfill({ json: done ? finished : BUILDS }));
  await page.goto('/#/builds');
  const running = rows(page).nth(0);
  await expect(running).toContainText(en.builds.state.building);
  done = true;
  await expect(running).toContainText(en.builds.state.done, { timeout: 10_000 });
  await expect(running.getByRole('link', { name: en.builds.download })).toHaveAttribute(
    'href',
    `/api/builds/${RUNNING}/iso`,
  );
});
