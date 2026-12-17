import { fieldError } from '@distro-forge/core';
import { expect, type Page, test, type WebSocketRoute } from '@playwright/test';
import type { JobEvent } from '../src/api';
import en from '../src/locales/en.json' with { type: 'json' };
import { ALL_OK, draft, JOB_ID, type MockOptions, mockApi, seedDraft } from './mock-api';

const EVENTS = /\/api\/builds\/[^/]+\/events$/;

async function openProgress(page: Page, options: MockOptions = {}) {
  const api = await mockApi(page, { job: { state: 'queued' }, ...options });
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(EVENTS, (ws) => {
    sockets.push(ws);
  });
  await page.goto(`/#/builds/${JOB_ID}`);
  await expect.poll(() => sockets.length).toBe(1);
  const send = (event: JobEvent) => sockets.at(-1)?.send(JSON.stringify(event));
  return { api, sockets, send };
}

const phases = (page: Page) => page.getByRole('list', { name: en.progress.phases });

test('shows generating, building, testing and done in order, then the download link', async ({
  page,
}) => {
  const { send } = await openProgress(page);
  await expect(phases(page).locator('[aria-current="step"]')).toContainText(
    en.progress.phase.queued,
  );

  for (const state of ['generating', 'building', 'testing'] as const) {
    send({ type: 'state', state });
    await expect(phases(page).locator('[aria-current="step"]')).toContainText(
      en.progress.phase[state],
    );
    await expect(page.getByText(en.progress.status[state])).toBeVisible();
  }
  send({ type: 'log', line: 'I: Bootstrap complete', seq: 1 });
  await expect(page.getByRole('log')).toContainText('I: Bootstrap complete');

  send({
    type: 'done',
    isoPath: '/home/u/.local/share/distro-forge/jobs/x/out/forge-lab-amd64.iso',
  });
  send({ type: 'state', state: 'done' });

  const download = page.getByRole('link', { name: new RegExp(en.progress.download) });
  await expect(download).toHaveAttribute('href', `/api/builds/${JOB_ID}/iso`);
  await expect(page.getByText('forge-lab-amd64.iso')).toBeVisible();
  await expect(page.getByText(en.progress.status.done)).toBeVisible();
  await expect(page.getByRole('button', { name: en.progress.cancel })).toHaveCount(0);
});

test('an error event shows the failed phase and the last log lines', async ({ page }) => {
  const { send } = await openProgress(page);
  send({ type: 'state', state: 'building' });
  send({
    type: 'error',
    phase: 'building',
    tail: ['E: Unable to locate package htopp', 'P: Begin unmounting filesystems...'],
  });
  send({ type: 'state', state: 'failed' });

  await expect(page.getByText(en.progress.failed.building)).toBeVisible();
  const tail = page.getByRole('region', { name: en.progress.tail });
  await expect(tail).toContainText('E: Unable to locate package htopp');
  await expect(tail).toContainText('P: Begin unmounting filesystems...');
  await expect(phases(page).locator('[data-state="failed"]')).toContainText(
    en.progress.phase.building,
  );
  await expect(page.getByRole('img', { name: en.progress.bootScreen })).toHaveCount(0);
  await expect(page.getByRole('link', { name: en.progress.serialLog })).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText(/work folder of this build is kept/i);
  await expect(page.getByRole('main')).toContainText(/work folder has been removed/i);
});

test('a boot test that gave up shows what the screen showed and links to the whole serial log', async ({
  page,
}) => {
  const { send } = await openProgress(page, { bootScreenshot: true });
  send({ type: 'state', state: 'testing' });
  send({ type: 'error', phase: 'testing', tail: ['Begin: Loading essential drivers ... done.'] });
  send({ type: 'state', state: 'failed' });

  await expect(page.getByText(en.progress.failed.testing)).toBeVisible();
  const screen = page.getByRole('img', { name: en.progress.bootScreen });
  await expect(screen).toBeVisible();
  await expect.poll(() => screen.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await expect(screen).toHaveAttribute('src', `/api/builds/${JOB_ID}/boot/screenshot.png`);
  const serial = page.getByRole('link', { name: en.progress.serialLog });
  await expect(serial).toHaveAttribute('href', `/api/builds/${JOB_ID}/boot/serial.log`);
  await expect(serial).toHaveAttribute('target', '_blank');
});

test('a boot test that left no screenshot still links to the serial log', async ({ page }) => {
  const { send } = await openProgress(page);
  send({
    type: 'error',
    phase: 'testing',
    tail: ['qemu-system-x86_64: -cdrom /x.iso: Could not open'],
  });
  send({ type: 'state', state: 'failed' });

  await expect(page.getByRole('link', { name: en.progress.serialLog })).toBeVisible();
  await expect(page.getByRole('img', { name: en.progress.bootScreen })).toHaveCount(0);
});

test('a build stopped by a server restart says so', async ({ page }) => {
  const { send } = await openProgress(page);
  send({
    type: 'error',
    phase: 'building',
    tail: ['distro-forge: interrupted while building because the server stopped'],
    reason: 'interrupted',
  });
  send({ type: 'state', state: 'failed' });
  await expect(page.getByText(en.progress.interrupted)).toBeVisible();
});

test('cancel asks first and then calls cancelBuild', async ({ page }) => {
  const { api, send } = await openProgress(page);
  send({ type: 'state', state: 'building' });

  await page.getByRole('button', { name: en.progress.cancel }).click();
  await page.getByRole('button', { name: en.progress.keepBuilding }).click();
  expect(api.cancels).toEqual([]);

  await page.getByRole('button', { name: en.progress.cancel }).click();
  await page.getByRole('button', { name: en.progress.confirmCancel }).click();
  await expect.poll(() => api.cancels).toEqual([JOB_ID]);

  send({ type: 'state', state: 'cancelled' });
  await expect(page.getByText(en.progress.status.cancelled)).toBeVisible();
  await expect(page.getByRole('button', { name: en.progress.cancel })).toHaveCount(0);
});

test('a cancel the server does not take says why and can be tried again', async ({ page }) => {
  const { send } = await openProgress(page);
  await page.route('**/api/builds/*/cancel', (route) =>
    route.fulfill({ status: 500, json: { error: 'podman is not answering' } }),
  );
  send({ type: 'state', state: 'building' });

  await page.getByRole('button', { name: en.progress.cancel }).click();
  await page.getByRole('button', { name: en.progress.confirmCancel }).click();

  await expect(page.getByRole('alert')).toContainText('podman is not answering');
  await expect(page.getByRole('button', { name: en.progress.cancel })).toBeEnabled();
});

test('building again a Blueprint the server now rejects lists the reasons', async ({ page }) => {
  const { send } = await openProgress(page, {
    rejectBuild: [
      fieldError('packages.add[0]', 'packageVirtual', { name: 'editor', providers: 'nano, vim' }),
    ],
  });
  send({ type: 'state', state: 'building' });
  send({
    type: 'error',
    phase: 'building',
    tail: ["E: Package 'editor' has no installation candidate"],
  });
  send({ type: 'state', state: 'failed' });

  await page.getByRole('button', { name: en.progress.retry }).click();

  await expect(page.getByRole('alert')).toContainText(
    'Package "editor" is virtual, provided by nano, vim; use one of those packages instead',
  );
  await expect(page.getByRole('button', { name: en.progress.retry })).toBeEnabled();
});

test('after a dropped connection it reconnects and the replayed history does not repeat lines', async ({
  page,
}) => {
  const { sockets, send } = await openProgress(page);
  send({ type: 'state', state: 'building' });
  send({ type: 'log', line: 'line one', seq: 1 });
  send({ type: 'log', line: 'line two', seq: 2 });
  await expect(page.getByRole('log')).toContainText('line two');

  await sockets[0]?.close();
  await expect(page.getByText(en.progress.reconnecting)).toBeVisible();
  await expect.poll(() => sockets.length, { timeout: 5000 }).toBe(2);

  send({ type: 'log', line: 'line one', seq: 1 });
  send({ type: 'log', line: 'line two', seq: 2 });
  send({ type: 'log', line: 'line three', seq: 3 });
  send({ type: 'state', state: 'building' });
  await expect(page.getByRole('log').locator('.log-line')).toHaveText([
    'line one',
    'line two',
    'line three',
  ]);
  await expect(page.getByText(en.progress.reconnecting)).toHaveCount(0);
});

test('an unknown build shows a way back to the wizard', async ({ page }) => {
  await mockApi(page, { jobMissing: true });
  await page.routeWebSocket(EVENTS, () => {});
  await page.goto(`/#/builds/${JOB_ID}`);
  await expect(page.getByText(en.progress.missing.title)).toBeVisible();
  await page.getByRole('button', { name: en.progress.missing.action }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.steps.base.title);
});

test('a build opened while the API is down says the server cannot be reached, not that the build failed, and loads on retry', async ({
  page,
}) => {
  await mockApi(page);
  await page.routeWebSocket(EVENTS, () => {});
  const BUILD = /\/api\/builds\/[^/]+$/;
  await page.route(BUILD, (route) =>
    route.fulfill({ status: 502, contentType: 'text/plain', body: '' }),
  );
  await page.goto(`/#/builds/${JOB_ID}`);
  await expect(page.getByText(en.errors.offline)).toBeVisible();
  await expect(page.getByText(en.progress.status.failed)).toHaveCount(0);
  await page.unroute(BUILD);
  await page.getByRole('button', { name: en.progress.unreachable }).click();
  await expect(phases(page)).toBeVisible();
});

test('retrying a build page after the API comes back also refreshes the system check in the header', async ({
  page,
}) => {
  await mockApi(page);
  await page.routeWebSocket(EVENTS, () => {});
  const DOWN = /\/api\/(doctor|builds\/[^/]+)$/;
  await page.route(DOWN, (route) =>
    route.fulfill({ status: 502, contentType: 'text/plain', body: '' }),
  );
  await page.goto(`/#/builds/${JOB_ID}`);
  const chip = page.getByRole('banner').getByRole('link', { name: en.doctor.chip.failed });
  await expect(chip).toBeVisible();
  await page.unroute(DOWN);
  await page.getByRole('button', { name: en.progress.unreachable }).click();
  await expect(phases(page)).toBeVisible();
  await expect(
    page.getByRole('banner').getByRole('link', { name: en.doctor.chip.ok }),
  ).toBeVisible();
});

test('a build the server refuses to load shows the reason, not that the build failed', async ({
  page,
}) => {
  await mockApi(page);
  await page.routeWebSocket(EVENTS, () => {});
  await page.route(/\/api\/builds\/[^/]+$/, (route) =>
    route.fulfill({
      status: 403,
      json: { error: 'Distro Forge only answers requests from this computer' },
    }),
  );
  await page.goto(`/#/builds/${JOB_ID}`);
  await expect(page.getByRole('alert')).toContainText(
    'Distro Forge only answers requests from this computer',
  );
  await expect(page.getByText(en.progress.status.failed)).toHaveCount(0);
});

test('a failing doctor check opens the system check, shows its fix and keeps the build button disabled', async ({
  page,
}) => {
  await mockApi(page, {
    doctor: [
      ...ALL_OK.filter((c) => c.id !== 'qemu'),
      {
        id: 'qemu',
        ok: false,
        hint: 'Install QEMU: sudo dnf install qemu-system-x86',
        commands: ['sudo dnf install qemu-system-x86'],
      },
    ],
  });
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.doctor.title);
  const row = (name: string) =>
    page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
  const qemu = row(en.doctor.checks.qemu.name);
  await expect(qemu).toContainText(en.doctor.checks.qemu.fix);
  await expect(qemu.getByText('sudo dnf install qemu-system-x86')).toBeVisible();
  await expect(row(en.doctor.checks.podman.name)).toContainText(en.doctor.ok);

  await page.getByRole('button', { name: en.doctor.continue }).click();
  await page
    .getByRole('navigation', { name: en.wizard.steps })
    .getByRole('link', { name: en.steps.review.nav })
    .click();
  await expect(page.getByRole('button', { name: en.review.build })).toBeDisabled();
  await expect(page.getByText(en.review.blocked.doctor)).toBeVisible();
  await expect(
    page.getByRole('banner').getByRole('link', { name: en.doctor.chip.problems }),
  ).toBeVisible();
});

test('the system check gives the commands the server found for this machine, such as apt on Ubuntu', async ({
  page,
}) => {
  await mockApi(page, {
    doctor: [
      {
        id: 'podman',
        ok: false,
        hint: 'Install Podman: sudo apt install podman',
        commands: ['sudo apt install podman'],
      },
      ...ALL_OK.filter((c) => c.id !== 'podman' && c.id !== 'qemu' && c.id !== 'shellcheck'),
      {
        id: 'qemu',
        ok: false,
        hint: 'Install QEMU 9.1 or newer: sudo apt install qemu-system-x86.',
        commands: ['sudo apt install qemu-system-x86'],
      },
      {
        id: 'shellcheck',
        ok: false,
        hint: 'Install ShellCheck: sudo apt install shellcheck',
        commands: ['sudo apt install shellcheck'],
      },
    ],
  });
  await page.goto('/#/doctor');

  const row = (name: string) =>
    page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
  await expect(
    row(en.doctor.checks.podman.name).getByText('sudo apt install podman'),
  ).toBeVisible();
  await expect(
    row(en.doctor.checks.qemu.name).getByText('sudo apt install qemu-system-x86'),
  ).toBeVisible();
  await expect(row(en.doctor.checks.qemu.name)).toContainText('Ubuntu 24.04 only offers QEMU 8.2');
  await expect(
    row(en.doctor.checks.shellcheck.name).getByText('sudo apt install shellcheck'),
  ).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('dnf');
});

test('review summarises the blueprint and Build ISO opens the progress page', async ({ page }) => {
  const api = await mockApi(page);
  await page.routeWebSocket(EVENTS, () => {});
  await seedDraft(
    page,
    draft((bp) => {
      bp.name = 'Forge Lab';
      bp.packages.add = ['htop', 'git'];
    }),
  );
  await page.goto('/#/step/review');

  const summary = page.getByRole('region', { name: en.review.summary });
  await expect(summary).toContainText('Forge Lab');
  await expect(summary).toContainText('htop');
  await expect(summary).toContainText(en.desktop.environments.kde.name);

  const build = page.getByRole('button', { name: en.review.build });
  await expect(build).toBeEnabled();
  await build.click();

  await expect(page).toHaveURL(new RegExp(`#/builds/${JOB_ID}$`));
  expect(api.builds.at(-1)?.packages.add).toEqual(['htop', 'git']);
  await expect(page.getByText('Forge Lab')).toBeVisible();
});

test('a build the server rejects lists the errors with a link to the step that fixes them', async ({
  page,
}) => {
  await mockApi(page, {
    rejectBuild: [
      fieldError('packages.add[0]', 'packageUnknown', {
        name: 'htop',
        release: 'trixie',
        areas: 'main',
      }),
    ],
  });
  await page.goto('/#/step/review');
  await page.getByRole('button', { name: en.review.build }).click();

  const problems = page.getByRole('region', { name: en.review.problems });
  await expect(problems).toContainText('Package "htop" does not exist in Debian trixie (main)');
  await problems.getByRole('link', { name: new RegExp(en.steps.packages.nav) }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.steps.packages.title);
});

test('the log keeps following new lines until the reader scrolls up', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { send } = await openProgress(page);
  send({ type: 'state', state: 'building' });
  for (let seq = 1; seq <= 60; seq++)
    send({
      type: 'log',
      line: `Get:${seq} http://deb.debian.org/debian trixie/main amd64 libexample${seq} amd64 1.${seq}-2 [${seq * 7} kB]`,
      seq,
    });
  const log = page.getByRole('log');
  const follow = page.getByRole('checkbox', { name: en.progress.follow });
  const atBottom = () => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 4);

  await expect(log).toContainText('libexample60');
  await page.waitForTimeout(500);
  await expect(follow).toBeChecked();
  await expect.poll(atBottom).toBe(true);

  await log.hover();
  await page.mouse.wheel(0, -400);
  await expect(follow).not.toBeChecked();
  send({ type: 'log', line: 'a new line', seq: 61 });
  await expect(log).toContainText('a new line');
  expect(await atBottom()).toBe(false);

  await follow.check();
  await expect.poll(atBottom).toBe(true);
});
