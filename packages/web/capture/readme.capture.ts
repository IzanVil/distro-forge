import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type Page, test } from '@playwright/test';
import type { JobEvent } from '../src/api';
import en from '../src/locales/en.json' with { type: 'json' };
import es from '../src/locales/es.json' with { type: 'json' };
import { JOB_ID, mockApi } from '../tests/mock-api';

const MEDIA_DIR =
  process.env.DISTRO_FORGE_MEDIA_DIR ??
  join(import.meta.dirname, '..', '..', '..', 'docs', 'media');
const EVENTS = /\/api\/builds\/[^/]+\/events$/;
const PAUSE_MS = 900;

const BOOTSTRAP_LOG: [string, number][] = [
  ['distro-forge: preparing', 300],
  ['P: Begin bootstrapping system...', 300],
  ['I: Retrieving InRelease', 200],
  ['I: Checking Release signature', 200],
  ['I: Retrieving Packages', 200],
  ['I: Validating Packages', 200],
  ['I: Resolving dependencies of required packages...', 200],
  ['I: Extracting base-files...', 150],
  ['I: Installing core packages...', 300],
  ['I: Base system installed successfully.', 300],
];

const CHROOT_LOG = [
  'distro-forge: building',
  'P: Begin installing packages (install pass)...',
  'Get:1 http://deb.debian.org/debian trixie/main amd64 htop amd64 3.4.1-5 [174 kB]',
  'Get:2 http://deb.debian.org/debian trixie/main amd64 git amd64 1:2.47.3-0+deb13u1 [8862 kB]',
  'Get:3 http://deb.debian.org/debian trixie/main amd64 plasma-desktop amd64 4:6.3.6-1 [2408 kB]',
  'Setting up htop (3.4.1-5) ...',
  'Setting up git (1:2.47.3-0+deb13u1) ...',
  'Setting up plasma-desktop (4:6.3.6-1) ...',
];

const BINARY_LOG = [
  'distro-forge: packaging',
  'P: Begin building binary image...',
  'P: Begin installing linux-image...',
  'Parallel mksquashfs: Using 8 processors',
  'xorriso : UPDATE :  42.61% done',
  'xorriso : UPDATE : 100.00% done',
  'P: Build completed successfully',
];

type Locale = typeof en;

async function shot(page: Page, dir: string, name: string): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

async function next(page: Page, t: Locale, step: keyof Locale['steps']): Promise<void> {
  await page.waitForTimeout(PAUSE_MS);
  await page
    .getByRole('button', { name: t.wizard.next.replace('{{step}}', t.steps[step].nav) })
    .click();
  await page.getByRole('heading', { level: 1, name: t.steps[step].title }).waitFor();
}

async function addPackage(page: Page, t: Locale, name: string): Promise<void> {
  const search = page.getByRole('combobox', { name: t.packages.add.search });
  await search.pressSequentially(name, { delay: 90 });
  await page.getByRole('option', { name: new RegExp(`^${name}\\s`) }).click();
  await page.waitForTimeout(500);
}

async function walkThrough(page: Page, language: 'en' | 'es', t: Locale): Promise<void> {
  const dir = join(MEDIA_DIR, language);
  mkdirSync(dir, { recursive: true });
  await page.addInitScript((value) => {
    if (localStorage.getItem('distro-forge.language') === null)
      localStorage.setItem('distro-forge.language', value);
  }, language);
  await mockApi(page, { job: { state: 'queued' } });
  const sockets: { send: (message: string) => void }[] = [];
  await page.routeWebSocket(EVENTS, (ws) => {
    sockets.push(ws);
  });
  const send = (event: JobEvent) => sockets.at(-1)?.send(JSON.stringify(event));

  await page.goto('/#/doctor');
  await page.getByText(t.doctor.allOk).waitFor();
  await shot(page, dir, '1-doctor');
  await page.waitForTimeout(PAUSE_MS);
  await page.getByRole('button', { name: t.doctor.continue }).click();

  await page.getByRole('heading', { level: 1, name: t.steps.base.title }).waitFor();
  const name = page.getByLabel(t.base.name.label);
  await name.clear();
  await name.pressSequentially('Forge Lab', { delay: 90 });
  await shot(page, dir, '2-base');
  await next(page, t, 'desktop');
  await shot(page, dir, '3-desktop');

  await next(page, t, 'packages');
  await addPackage(page, t, 'htop');
  await addPackage(page, t, 'git');
  await shot(page, dir, '4-packages');

  await next(page, t, 'appearance');
  await shot(page, dir, '5-appearance');

  await next(page, t, 'system');
  const hostname = page.getByLabel(t.system.hostname.label);
  await hostname.clear();
  await hostname.pressSequentially('forge-lab', { delay: 90 });
  await shot(page, dir, '6-system');

  await next(page, t, 'scripts');
  await page.getByRole('button', { name: t.scripts.add }).click();
  await page
    .getByLabel(t.scripts.name.label, { exact: true })
    .pressSequentially('welcome', { delay: 70 });
  await page
    .getByLabel(t.scripts.content.label, { exact: true })
    .pressSequentially('echo "Welcome to Forge Lab" > /etc/motd', { delay: 30 });
  await shot(page, dir, '7-scripts');

  await next(page, t, 'review');
  await shot(page, dir, '8-review');
  await page.waitForTimeout(PAUSE_MS);
  await page.getByRole('button', { name: t.review.build }).click();

  await page.waitForURL(new RegExp(`#/builds/${JOB_ID}$`));
  await page.getByRole('list', { name: t.progress.phases }).waitFor();
  while (sockets.length === 0) await page.waitForTimeout(50);
  let seq = 0;
  const lines = async (entries: string[], pause = 180) => {
    for (const line of entries) {
      seq += 1;
      send({ type: 'log', line, seq });
      await page.waitForTimeout(pause);
    }
  };
  await page.waitForTimeout(PAUSE_MS);
  send({ type: 'state', state: 'generating' });
  await page.waitForTimeout(600);
  send({ type: 'state', state: 'building' });
  for (const [line, pause] of BOOTSTRAP_LOG) await lines([line], pause);
  await lines(CHROOT_LOG);
  await shot(page, dir, '9-progress');
  await lines(BINARY_LOG);
  send({ type: 'state', state: 'testing' });
  await page.waitForTimeout(1800);
  send({
    type: 'done',
    isoPath: `/home/demo/.local/share/distro-forge/jobs/${JOB_ID}/out/forge-lab-amd64.iso`,
  });
  send({ type: 'state', state: 'done' });
  await page.getByRole('link', { name: new RegExp(t.progress.download) }).waitFor();
  await shot(page, dir, '10-done');
  await page.waitForTimeout(2500);

  const video = page.video();
  await page.close();
  await video?.saveAs(join(dir, 'flow.webm'));
}

test('README media in English', async ({ page }) => {
  await walkThrough(page, 'en', en);
});

test('README media in Spanish', async ({ page }) => {
  await walkThrough(page, 'es', es);
});
