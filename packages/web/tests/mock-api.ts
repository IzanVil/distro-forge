import {
  type Blueprint,
  defaultBlueprint,
  type FieldError,
  fieldError,
  generateTree,
  parseBlueprint,
} from '@distro-forge/core';
import type { Page } from '@playwright/test';
import type { DoctorCheck, Job, PackageInfo } from '../src/api';

export const PACKAGES: PackageInfo[] = [
  { name: 'btop', description: 'Modern and colorful command line resource monitor', sizeKb: 1890 },
  {
    name: 'curl',
    description: 'command line tool for transferring data with URL syntax',
    sizeKb: 502,
  },
  {
    name: 'firefox-esr',
    description: 'Mozilla Firefox web browser - Extended Support Release (ESR)',
    sizeKb: 262144,
  },
  { name: 'git', description: 'fast, scalable, distributed revision control system', sizeKb: 9528 },
  { name: 'htop', description: 'interactive processes viewer', sizeKb: 424 },
  { name: 'nano', description: 'small, friendly text editor inspired by Pico', sizeKb: 2911 },
  { name: 'neovim', description: 'heavily refactored vim fork', sizeKb: 5120 },
  { name: 'vim', description: 'Vi IMproved - enhanced vi editor', sizeKb: 4100 },
];

export const ALL_OK: DoctorCheck[] = [
  { id: 'podman', ok: true },
  { id: 'podman-rootless', ok: true },
  { id: 'qemu', ok: true },
  { id: 'kvm', ok: true },
  { id: 'disk', ok: true },
  { id: 'shellcheck', ok: true },
];

export interface MockOptions {
  doctor?: DoctorCheck[];
  job?: Partial<Job>;
  jobMissing?: boolean;
  rejectBuild?: FieldError[];
  bootScreenshot?: boolean;
  builds?: Job[];
  deleteError?: string;
}

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export interface MockApi {
  validations: Blueprint[];
  previews: Blueprint[];
  searches: { q: string; release: string | null; nonFreeFirmware: string | null }[];
  builds: Blueprint[];
  cancels: string[];
  deletes: string[];
}

export const JOB_ID = '0d8f5c1e-6a2b-4c3d-9e8f-7a6b5c4d3e2f';

function serverErrors(input: unknown): FieldError[] {
  const parsed = parseBlueprint(input);
  if (!parsed.ok) return parsed.errors;
  const known = new Set(PACKAGES.map((p) => p.name));
  const { add, remove } = parsed.value.packages;
  const missing = (names: string[], field: string): FieldError[] =>
    names.flatMap((name, i) =>
      known.has(name)
        ? []
        : [
            fieldError(`packages.${field}[${i}]`, 'packageUnknown', {
              name,
              release: parsed.value.base.release,
              areas: parsed.value.base.nonFreeFirmware ? 'main, non-free-firmware' : 'main',
            }),
          ],
    );
  return [...missing(add, 'add'), ...missing(remove, 'remove')];
}

export function draft(patch: (bp: Blueprint) => void): Blueprint {
  const bp = defaultBlueprint();
  patch(bp);
  return bp;
}

export async function seedDraft(page: Page, bp: Blueprint): Promise<void> {
  await page.addInitScript((value) => {
    if (sessionStorage.getItem('seeded') === null) {
      localStorage.setItem('distro-forge.draft', value);
      localStorage.setItem('distro-forge.language', 'en');
      sessionStorage.setItem('seeded', '1');
    }
  }, JSON.stringify(bp));
}

export async function mockApi(page: Page, options: MockOptions = {}): Promise<MockApi> {
  const calls: MockApi = {
    validations: [],
    previews: [],
    searches: [],
    builds: [],
    cancels: [],
    deletes: [],
  };
  await page.addInitScript(() => {
    if (localStorage.getItem('distro-forge.language') === null)
      localStorage.setItem('distro-forge.language', 'en');
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const body = (): unknown => request.postDataJSON();

    if (path === '/api/blueprint/validate') {
      const input = body();
      calls.validations.push(input as Blueprint);
      const errors = serverErrors(input);
      return route.fulfill(
        errors.length === 0 ? { json: { errors: [] } } : { status: 400, json: { errors } },
      );
    }
    if (path === '/api/blueprint/preview') {
      const input = body();
      calls.previews.push(input as Blueprint);
      const parsed = parseBlueprint(input);
      if (!parsed.ok) return route.fulfill({ status: 400, json: { errors: parsed.errors } });
      return route.fulfill({ json: Object.fromEntries(generateTree(parsed.value)) });
    }
    if (path === '/api/packages') {
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      calls.searches.push({
        q,
        release: url.searchParams.get('release'),
        nonFreeFirmware: url.searchParams.get('nonFreeFirmware'),
      });
      const found = PACKAGES.filter(
        (p) => p.name.includes(q) || p.description.toLowerCase().includes(q),
      );
      found.sort(
        (a, b) => Number(b.name === q) - Number(a.name === q) || a.name.localeCompare(b.name),
      );
      return route.fulfill({ json: found });
    }
    if (path === '/api/doctor') return route.fulfill({ json: options.doctor ?? ALL_OK });
    if (path === '/api/builds' && request.method() === 'POST') {
      const input = body();
      const errors = options.rejectBuild ?? serverErrors(input);
      if (errors.length > 0) return route.fulfill({ status: 400, json: { errors } });
      calls.builds.push(input as Blueprint);
      const job: Job = {
        id: JOB_ID,
        blueprint: input as Blueprint,
        state: 'queued',
        createdAt: new Date().toISOString(),
        ...options.job,
      };
      return route.fulfill({ status: 201, json: job });
    }
    if (path === '/api/builds' && request.method() === 'GET')
      return route.fulfill({
        json: (options.builds ?? []).filter((item) => !calls.deletes.includes(item.id)),
      });
    const removed = /^\/api\/builds\/([^/]+)$/.exec(path);
    if (removed !== null && request.method() === 'DELETE') {
      if (options.deleteError !== undefined)
        return route.fulfill({ status: 500, json: { error: options.deleteError } });
      calls.deletes.push(decodeURIComponent(removed[1] ?? ''));
      return route.fulfill({ status: 204 });
    }
    const boot = /^\/api\/builds\/[^/]+\/boot\/(screenshot\.png|serial\.log)$/.exec(path);
    if (boot !== null) {
      if (boot[1] === 'serial.log')
        return route.fulfill({
          contentType: 'text/plain; charset=utf-8',
          body: 'serial line 1\nserial line 2\n',
        });
      if (options.bootScreenshot === true)
        return route.fulfill({ contentType: 'image/png', body: ONE_PIXEL_PNG });
      return route.fulfill({
        status: 404,
        json: { error: 'The boot test left no screenshot.png' },
      });
    }
    const build = /^\/api\/builds\/([^/]+)(\/cancel)?$/.exec(path);
    if (build !== null) {
      const id = decodeURIComponent(build[1] ?? '');
      if (options.jobMissing === true)
        return route.fulfill({ status: 404, json: { error: 'Build not found' } });
      const job: Job = {
        id,
        blueprint: calls.builds.at(-1) ?? defaultBlueprint(),
        state: 'building',
        createdAt: new Date().toISOString(),
        ...options.job,
      };
      if (build[2] !== undefined) {
        calls.cancels.push(id);
        return route.fulfill({ status: 202, json: job });
      }
      return route.fulfill({ json: job });
    }
    return route.fulfill({
      status: 404,
      json: { error: `Not mocked: ${request.method()} ${path}` },
    });
  });
  return calls;
}
