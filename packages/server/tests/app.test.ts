import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { BuildEvent, BuildOptions } from '@distro-forge/builder';
import { type Blueprint, defaultBlueprint, generateTree } from '@distro-forge/core';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import type { DoctorCheck, runDoctor } from '../src/doctor.js';
import { PackageIndexes } from '../src/package-index.js';
import { type JobEvent, JobRunner, type JobRunnerDeps } from '../src/runner.js';
import { validateScripts } from '../src/scripts-check.js';
import { type Job, JobStore } from '../src/store.js';
import { FAKE_PODMAN, fakePodmanLog, tempDir } from './helpers.js';

const FAKE_SHELLCHECK = fileURLToPath(new URL('./fixtures/fake-shellcheck.sh', import.meta.url));
const PACKAGES_GZ = readFileSync(new URL('./fixtures/Packages.gz', import.meta.url));
const HOST = { host: 'localhost:4173' };

type FakeBuild = (tree: Map<string, string>, opts: BuildOptions) => AsyncGenerator<BuildEvent>;

function isoBuild(lines: string[] = ['one', 'two']): FakeBuild {
  return async function* (_tree, opts) {
    for (const line of lines) yield { type: 'log', line };
    const iso = join(opts.workDir, 'live-image-amd64.hybrid.iso');
    writeFileSync(iso, 'ISO');
    yield { type: 'done', isoPath: iso };
  };
}

function gatedBuild() {
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const build: FakeBuild = async function* (tree, opts) {
    yield { type: 'log', line: 'one' };
    yield { type: 'log', line: 'two' };
    const aborted = new Promise<'aborted'>((resolve) => {
      if (opts.signal?.aborted === true) resolve('aborted');
      opts.signal?.addEventListener('abort', () => resolve('aborted'), { once: true });
    });
    if ((await Promise.race([gate.then(() => 'open' as const), aborted])) === 'aborted') {
      yield { type: 'cancelled' };
      return;
    }
    yield* isoBuild(['three'])(tree, opts);
  };
  return { build, open };
}

function fixtureFetch() {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response(new Uint8Array(PACKAGES_GZ));
  }) as typeof fetch;
  return { impl, calls };
}

function releaseFetch(byRelease: Record<string, string>) {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const content = byRelease[/\/dists\/([^/]+)\//.exec(url)?.[1] ?? ''];
    if (content === undefined) return new Response('', { status: 404, statusText: 'Not Found' });
    return new Response(new Uint8Array(gzipSync(content)));
  }) as typeof fetch;
  return { impl, calls };
}

function componentFetch(byComponent: Record<string, string>) {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const content = byComponent[/\/dists\/[^/]+\/([^/]+)\//.exec(url)?.[1] ?? ''];
    if (content === undefined) return new Response('', { status: 404, statusText: 'Not Found' });
    return new Response(new Uint8Array(gzipSync(content)));
  }) as typeof fetch;
  return { impl, calls };
}

const FIRMWARE_ARCHIVE = {
  main: 'Package: vim\nDescription: Vi IMproved - enhanced vi editor\n\nPackage: wireless-tools\nDescription: Tools for manipulating Linux Wireless Extensions\n\n',
  'non-free-firmware':
    'Package: firmware-iwlwifi\nDescription: Binary firmware for Intel Wireless cards\n\nPackage: firmware-nvidia-graphics\nDescription: Binary firmware for Nvidia GPUs\n\n',
};

const offlineFetch = (async () => {
  throw new TypeError('fetch failed');
}) as typeof fetch;

const HEALTHY: DoctorCheck[] = [{ id: 'podman', ok: true }];

interface Setup {
  build?: FakeBuild;
  fetchImpl?: typeof fetch;
  doctor?: typeof runDoctor;
  shellcheckBin?: string;
  indexes?: PackageIndexes;
  test?: JobRunnerDeps['test'];
}

let current: { app: FastifyInstance; runner: JobRunner; sockets: WebSocket[] } | undefined;

function setup(opts: Setup = {}) {
  fakePodmanLog();
  const dataDir = tempDir();
  const store = new JobStore(dataDir, { podmanBin: FAKE_PODMAN });
  const runner = new JobRunner({
    store,
    generate: generateTree,
    build: opts.build ?? isoBuild(),
    test: opts.test ?? (async () => ({ ok: true })),
    dataDir,
  });
  const fetch = fixtureFetch();
  const indexes =
    opts.indexes ??
    new PackageIndexes({
      cacheDir: join(dataDir, 'package-index'),
      mirror: 'http://mirror.test/debian',
      fetchImpl: opts.fetchImpl ?? fetch.impl,
    });
  const app = createApp({
    store,
    runner,
    indexes,
    doctor: opts.doctor ?? (async () => HEALTHY),
    validateScripts: (bp) => validateScripts(bp, opts.shellcheckBin ?? FAKE_SHELLCHECK),
  });
  const sockets: WebSocket[] = [];
  current = { app, runner, sockets };
  return { app, store, runner, dataDir, fetchCalls: fetch.calls, sockets };
}

afterEach(async () => {
  if (current !== undefined) {
    for (const socket of current.sockets) socket.terminate();
    await current.runner.whenIdle();
    await current.app.close();
    current = undefined;
  }
  vi.unstubAllEnvs();
});

function blueprint(change: (bp: Blueprint) => void = () => {}): Blueprint {
  const bp = defaultBlueprint();
  change(bp);
  return bp;
}

async function post(
  app: FastifyInstance,
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  return app.inject({
    method: 'POST',
    url,
    headers: { ...HOST, ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

async function remove(app: FastifyInstance, url: string) {
  return app.inject({ method: 'DELETE', url, headers: HOST });
}

async function get(app: FastifyInstance, url: string, headers: Record<string, string> = {}) {
  return app.inject({ method: 'GET', url, headers: { ...HOST, ...headers } });
}

async function connect(
  ctx: ReturnType<typeof setup>,
  id: string,
  headers: Record<string, string> = {},
) {
  const messages: JobEvent[] = [];
  await ctx.app.ready();
  const socket = await ctx.app.injectWS(
    `/api/builds/${id}/events`,
    { headers: { ...HOST, ...headers } },
    {
      onInit: (ws) =>
        ws.on('message', (data) => messages.push(JSON.parse(String(data)) as JobEvent)),
    },
  );
  ctx.sockets.push(socket);
  return { socket, messages };
}

describe('POST /api/blueprint/validate', () => {
  it('accepts a valid blueprint', async () => {
    const { app } = setup();
    const res = await post(app, '/api/blueprint/validate', blueprint());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ errors: [] });
  });

  it('answers a script too long for a Blueprint with its field error, even when the request is over 1 MiB', async () => {
    const { app } = setup();
    const huge = blueprint(
      (bp) =>
        (bp.firstBoot.scripts = [
          { name: 'big', content: `#!/bin/sh\n${'echo hello world\n'.repeat(70_000)}` },
        ]),
    );
    expect(JSON.stringify(huge).length).toBeGreaterThan(1024 * 1024);
    for (const url of ['/api/blueprint/validate', '/api/blueprint/preview', '/api/builds']) {
      const res = await post(app, url, huge);
      expect(res.statusCode, url).toBe(400);
      expect(res.json().errors, url).toEqual([
        expect.objectContaining({ path: 'firstBoot.scripts[0].content', code: 'scriptTooLong' }),
      ]);
    }
  });

  it('returns 400 with the field errors of an invalid blueprint', async () => {
    const { app } = setup();
    const res = await post(
      app,
      '/api/blueprint/validate',
      blueprint((bp) => (bp.system.hostname = 'Bad Host')),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().errors).toEqual([expect.objectContaining({ path: 'system.hostname' })]);
  });

  it('also reports unknown packages and shellcheck errors', async () => {
    const { app } = setup();
    const res = await post(
      app,
      '/api/blueprint/validate',
      blueprint((bp) => {
        bp.packages.add = ['vimm'];
        bp.firstBoot.scripts = [{ name: 'setup', content: '#!/bin/sh\n# BROKEN\n' }];
      }),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().errors.map((error: { path: string }) => error.path)).toEqual([
      'packages.add[0]',
      'firstBoot.scripts[0].content',
      'firstBoot.scripts[0].content',
    ]);
  });
});

describe('POST /api/blueprint/preview', () => {
  it('returns the generated configuration tree as an object', async () => {
    const { app } = setup();
    const res = await post(app, '/api/blueprint/preview', blueprint());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(Object.fromEntries(generateTree(blueprint())));
  });

  it('returns 400 with field errors for an invalid blueprint', async () => {
    const { app } = setup();
    const res = await post(app, '/api/blueprint/preview', { name: '' });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors.length).toBeGreaterThan(0);
  });
});

describe('GET /api/packages', () => {
  it('searches the package index', async () => {
    const { app } = setup();
    const res = await get(app, '/api/packages?q=vim');
    expect(res.statusCode).toBe(200);
    expect(res.json().map((pkg: { name: string }) => pkg.name)).toEqual([
      'vim',
      'vim-common',
      'vim-tiny',
      'neovim',
      'kakoune',
    ]);
    expect(res.json()[0]).toEqual({
      name: 'vim',
      description: 'Vi IMproved - enhanced vi editor',
      sizeKb: 3930,
    });
  });

  it('honours limit and returns nothing without a query', async () => {
    const { app } = setup();
    expect((await get(app, '/api/packages?q=vim&limit=2')).json()).toHaveLength(2);
    expect((await get(app, '/api/packages')).json()).toEqual([]);
  });

  it('searches the index of the release it is given, and the default release without one', async () => {
    const fetched = releaseFetch({
      forky: 'Package: forky-only\nDescription: Only in forky\n\n',
      trixie: 'Package: vim\nDescription: Vi IMproved\n\n',
    });
    const { app } = setup({ fetchImpl: fetched.impl });
    const names = async (url: string) =>
      (await get(app, url)).json().map((pkg: { name: string }) => pkg.name);
    expect(await names('/api/packages?q=only&release=forky')).toEqual(['forky-only']);
    expect(await names('/api/packages?q=only')).toEqual([]);
    expect(await names('/api/packages?q=vim')).toEqual(['vim']);
    expect(fetched.calls).toEqual([
      'http://mirror.test/debian/dists/forky/main/binary-amd64/Packages.gz',
      'http://mirror.test/debian/dists/trixie/main/binary-amd64/Packages.gz',
    ]);
  });

  it('rejects a release that is not a Debian release name without downloading anything', async () => {
    const { app, fetchCalls } = setup();
    const res = await get(app, `/api/packages?q=vim&release=${encodeURIComponent('../x')}`);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'release must be a Debian release name such as "trixie"' });
    expect(fetchCalls).toEqual([]);
  });

  it('returns 503 when the index cannot be loaded', async () => {
    const { app } = setup({ fetchImpl: offlineFetch });
    const res = await get(app, '/api/packages?q=vim');
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/package index/i);
  });
});

describe('packages from non-free-firmware', () => {
  it('accepts adding and removing firmware packages when the blueprint includes non-free firmware', async () => {
    const fetched = componentFetch(FIRMWARE_ARCHIVE);
    const { app } = setup({ fetchImpl: fetched.impl });
    const res = await post(
      app,
      '/api/blueprint/validate',
      blueprint((bp) => {
        bp.base.nonFreeFirmware = true;
        bp.packages.add = ['firmware-iwlwifi', 'vim'];
        bp.packages.remove = ['firmware-nvidia-graphics'];
      }),
    );
    expect(res.json()).toEqual({ errors: [] });
    expect(res.statusCode).toBe(200);
  });

  it('refuses firmware packages without non-free firmware, naming the areas it looked in', async () => {
    const fetched = componentFetch(FIRMWARE_ARCHIVE);
    const { app } = setup({ fetchImpl: fetched.impl });
    const res = await post(
      app,
      '/api/blueprint/validate',
      blueprint((bp) => {
        bp.base.nonFreeFirmware = false;
        bp.packages.add = ['firmware-iwlwifi'];
      }),
    );
    expect(res.json()).toEqual({
      errors: [
        {
          path: 'packages.add[0]',
          code: 'packageUnknown',
          message: 'Package "firmware-iwlwifi" does not exist in Debian trixie (main)',
          params: { name: 'firmware-iwlwifi', release: 'trixie', areas: 'main' },
        },
      ],
    });
    expect(fetched.calls).toEqual([
      'http://mirror.test/debian/dists/trixie/main/binary-amd64/Packages.gz',
    ]);
  });

  it('names both areas when a package is in neither', async () => {
    const { app } = setup({ fetchImpl: componentFetch(FIRMWARE_ARCHIVE).impl });
    const res = await post(
      app,
      '/api/blueprint/validate',
      blueprint((bp) => {
        bp.base.nonFreeFirmware = true;
        bp.packages.add = ['vimm'];
      }),
    );
    expect(res.json().errors).toEqual([
      {
        path: 'packages.add[0]',
        code: 'packageUnknown',
        message: 'Package "vimm" does not exist in Debian trixie (main, non-free-firmware)',
        params: { name: 'vimm', release: 'trixie', areas: 'main, non-free-firmware' },
      },
    ]);
  });

  it('searches non-free-firmware too when asked, ranking every match together', async () => {
    const fetched = componentFetch(FIRMWARE_ARCHIVE);
    const { app } = setup({ fetchImpl: fetched.impl });
    const names = async (url: string) =>
      (await get(app, url)).json().map((pkg: { name: string }) => pkg.name);
    expect(await names('/api/packages?q=wireless')).toEqual(['wireless-tools']);
    expect(fetched.calls).toEqual([
      'http://mirror.test/debian/dists/trixie/main/binary-amd64/Packages.gz',
    ]);
    expect(await names('/api/packages?q=wireless&nonFreeFirmware=true')).toEqual([
      'wireless-tools',
      'firmware-iwlwifi',
    ]);
    expect(await names('/api/packages?q=firmware-iwlwifi&nonFreeFirmware=true')).toEqual([
      'firmware-iwlwifi',
    ]);
  });
});

describe('POST /api/builds', () => {
  it('creates a job, answers 201 and runs it', async () => {
    const { app, store, runner } = setup();
    const res = await post(app, '/api/builds', blueprint());
    expect(res.statusCode).toBe(201);
    const job = res.json() as Job;
    expect(job.state).toBe('queued');
    expect(job.blueprint).toEqual(blueprint());
    await runner.whenIdle();
    expect((await store.get(job.id))?.state).toBe('done');
  });

  it('returns 400 for an invalid blueprint and creates nothing', async () => {
    const { app, store } = setup();
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.system.liveUser = 'root')),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().errors).toEqual([expect.objectContaining({ path: 'system.liveUser' })]);
    expect(await store.list()).toEqual([]);
  });

  it('rejects a package that does not exist with the path of that entry, before building', async () => {
    const { app, store } = setup();
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.packages.add = ['vim', 'vimm'])),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      errors: [
        {
          path: 'packages.add[1]',
          code: 'packageUnknown',
          message: 'Package "vimm" does not exist in Debian trixie (main, non-free-firmware)',
          params: { name: 'vimm', release: 'trixie', areas: 'main, non-free-firmware' },
        },
      ],
    });
    expect(await store.list()).toEqual([]);
  });

  it('rejects removing a package that does not exist', async () => {
    const { app } = setup();
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.packages.remove = ['nanoo'])),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().errors).toEqual([expect.objectContaining({ path: 'packages.remove[0]' })]);
  });

  it('accepts adding a virtual name that one package provides, which apt installs in its place', async () => {
    const { app } = setup();
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.packages.add = ['default-mta', 'libfoo-abi'])),
    );
    expect(res.statusCode).toBe(201);
  });

  it('rejects adding a virtual name that several packages provide, since apt refuses to choose, and names them', async () => {
    const { app, store } = setup();
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.packages.add = ['vim', 'editor'])),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      errors: [
        {
          path: 'packages.add[1]',
          code: 'packageVirtual',
          message:
            'Package "editor" is virtual, provided by nano, neovim, vim, vim-tiny; use one of those packages instead',
          params: { name: 'editor', providers: 'nano, neovim, vim, vim-tiny' },
        },
      ],
    });
    expect(await store.list()).toEqual([]);
  });

  it('rejects removing a virtual name, since apt would remove nothing', async () => {
    const { app } = setup();
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.packages.remove = ['default-mta'])),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().errors).toEqual([
      expect.objectContaining({
        path: 'packages.remove[0]',
        code: 'packageVirtual',
        params: { name: 'default-mta', providers: 'exim4-daemon-light' },
      }),
    ]);
  });

  it('rejects removing a package that apt refuses to remove because Debian needs it', async () => {
    const content =
      'Package: bash\nEssential: yes\n\nPackage: login\nProtected: yes\n\nPackage: vim\n';
    const indexes = new PackageIndexes({
      cacheDir: tempDir(),
      fetchImpl: (async () => new Response(new Uint8Array(gzipSync(content)))) as typeof fetch,
    });
    const { app } = setup({ indexes });
    const res = await post(
      app,
      '/api/blueprint/validate',
      blueprint((bp) => (bp.packages.remove = ['vim', 'bash', 'login'])),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().errors).toEqual([
      {
        path: 'packages.remove[1]',
        code: 'packageEssential',
        message: 'Package "bash" is essential to Debian and cannot be removed',
        params: { name: 'bash' },
      },
      expect.objectContaining({
        path: 'packages.remove[2]',
        code: 'packageEssential',
        params: { name: 'login' },
      }),
    ]);
    const added = await post(
      app,
      '/api/blueprint/validate',
      blueprint((bp) => (bp.packages.add = ['bash'])),
    );
    expect(added.statusCode).toBe(200);
  });

  it('names at most six providers of a virtual name', async () => {
    const content = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
      .map((name) => `Package: term-${name}\nProvides: x-terminal-emulator\n`)
      .join('\n');
    const indexes = new PackageIndexes({
      cacheDir: tempDir(),
      fetchImpl: (async () => new Response(new Uint8Array(gzipSync(content)))) as typeof fetch,
    });
    const { app } = setup({ indexes });
    const res = await post(
      app,
      '/api/blueprint/validate',
      blueprint((bp) => (bp.packages.add = ['x-terminal-emulator'])),
    );
    expect(res.json().errors[0].params.providers).toBe(
      'term-a, term-b, term-c, term-d, term-e, term-f, …',
    );
  });

  it('checks packages of the default Blueprint with indexes created without naming a mirror', async () => {
    const fetched = fixtureFetch();
    const indexes = new PackageIndexes({ cacheDir: tempDir(), fetchImpl: fetched.impl });
    const { release, mirror } = defaultBlueprint().base;
    const { app, store } = setup({ indexes });
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.packages.add = ['vimm'])),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      errors: [
        {
          path: 'packages.add[0]',
          code: 'packageUnknown',
          message: `Package "vimm" does not exist in Debian ${release} (main, non-free-firmware)`,
          params: { name: 'vimm', release, areas: 'main, non-free-firmware' },
        },
      ],
    });
    expect([...fetched.calls].sort()).toEqual([
      `${mirror}/dists/${release}/main/binary-amd64/Packages.gz`,
      `${mirror}/dists/${release}/non-free-firmware/binary-amd64/Packages.gz`,
    ]);
    expect(await store.list()).toEqual([]);
  });

  it('rejects a package that does not exist in a release other than the default one, before building', async () => {
    const { app, store, fetchCalls } = setup();
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => {
        bp.base.release = 'forky';
        bp.base.nonFreeFirmware = false;
        bp.packages.add = ['vimm'];
      }),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      errors: [
        {
          path: 'packages.add[0]',
          code: 'packageUnknown',
          message: 'Package "vimm" does not exist in Debian forky (main)',
          params: { name: 'vimm', release: 'forky', areas: 'main' },
        },
      ],
    });
    expect(fetchCalls).toEqual([
      'http://mirror.test/debian/dists/forky/main/binary-amd64/Packages.gz',
    ]);
    expect(await store.list()).toEqual([]);
  });

  it('checks each release against its own package index', async () => {
    const fetched = releaseFetch({
      trixie: 'Package: vim\nDescription: Vi IMproved\n\n',
      forky: 'Package: forky-only\nDescription: Only in forky\n\n',
    });
    const { app } = setup({ fetchImpl: fetched.impl });
    const check = (release: string, add: string[]) =>
      post(
        app,
        '/api/blueprint/validate',
        blueprint((bp) => {
          bp.base.release = release;
          bp.base.nonFreeFirmware = false;
          bp.packages.add = add;
        }),
      );
    expect((await check('trixie', ['vim'])).json()).toEqual({ errors: [] });
    expect((await check('forky', ['forky-only'])).json()).toEqual({ errors: [] });
    expect((await check('forky', ['vim'])).json()).toEqual({
      errors: [
        {
          path: 'packages.add[0]',
          code: 'packageUnknown',
          message: 'Package "vim" does not exist in Debian forky (main)',
          params: { name: 'vim', release: 'forky', areas: 'main' },
        },
      ],
    });
    expect((await check('trixie', ['forky-only'])).json()).toEqual({
      errors: [
        {
          path: 'packages.add[0]',
          code: 'packageUnknown',
          message: 'Package "forky-only" does not exist in Debian trixie (main)',
          params: { name: 'forky-only', release: 'trixie', areas: 'main' },
        },
      ],
    });
    expect(fetched.calls).toEqual([
      'http://mirror.test/debian/dists/trixie/main/binary-amd64/Packages.gz',
      'http://mirror.test/debian/dists/forky/main/binary-amd64/Packages.gz',
    ]);
  });

  it('returns 503 and creates nothing when the index of the Blueprint release cannot be downloaded', async () => {
    const { app, store } = setup({ fetchImpl: releaseFetch({ trixie: 'Package: vim\n\n' }).impl });
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => {
        bp.base.release = 'forky';
        bp.packages.add = ['vim'];
      }),
    );
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/package index.*dists\/forky\/.*404/i);
    expect(await store.list()).toEqual([]);
  });

  it('does not need the package index when no packages are added or removed', async () => {
    const { app } = setup({ fetchImpl: offlineFetch });
    expect((await post(app, '/api/builds', blueprint())).statusCode).toBe(201);
  });

  it('returns 503 and creates nothing when packages cannot be checked', async () => {
    const { app, store } = setup({ fetchImpl: offlineFetch });
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.packages.add = ['vim'])),
    );
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/package index/i);
    expect(await store.list()).toEqual([]);
  });

  it('returns 400 when shellcheck reports errors in a first-boot script', async () => {
    const { app, store } = setup();
    const res = await post(
      app,
      '/api/builds',
      blueprint(
        (bp) =>
          (bp.firstBoot.scripts = [{ name: 'setup', content: '#!/bin/sh\n# BROKEN\necho "x\n' }]),
      ),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().errors[0]).toEqual({
      path: 'firstBoot.scripts[0].content',
      code: 'scriptCheck',
      message: "Line 3: Couldn't parse this double quoted string. (SC1073)",
      params: { line: '3', message: "Couldn't parse this double quoted string.", check: '1073' },
    });
    expect(await store.list()).toEqual([]);
  });

  it('returns 503 when shellcheck is missing and there are scripts to check', async () => {
    const { app, store } = setup({ shellcheckBin: '/nonexistent/shellcheck' });
    const res = await post(
      app,
      '/api/builds',
      blueprint((bp) => (bp.firstBoot.scripts = [{ name: 'setup', content: 'echo hi\n' }])),
    );
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/shellcheck/i);
    expect(await store.list()).toEqual([]);
  });
});

describe('GET /api/builds and /api/builds/:id', () => {
  it('lists jobs newest first and returns one job', async () => {
    const { app, runner } = setup();
    const first = (await post(app, '/api/builds', blueprint())).json() as Job;
    const second = (await post(app, '/api/builds', blueprint())).json() as Job;
    await runner.whenIdle();
    const list = (await get(app, '/api/builds')).json() as Job[];
    expect(list.map((job) => job.id)).toEqual([second.id, first.id]);
    const one = await get(app, `/api/builds/${first.id}`);
    expect(one.statusCode).toBe(200);
    expect(one.json()).toEqual(expect.objectContaining({ id: first.id, state: 'done' }));
  });

  it('returns 404 for unknown and malformed ids', async () => {
    const { app } = setup();
    expect((await get(app, '/api/builds/00000000-0000-4000-8000-000000000000')).statusCode).toBe(
      404,
    );
    expect((await get(app, '/api/builds/..%2F..%2Fetc')).statusCode).toBe(404);
  });
});

describe('GET /api/builds/:id/iso', () => {
  it('returns 409 while the build has not finished', async () => {
    const gated = gatedBuild();
    const { app, store } = setup({ build: gated.build });
    const job = (await post(app, '/api/builds', blueprint())).json() as Job;
    await vi.waitFor(async () => expect((await store.readLog(job.id)).length).toBe(2));
    const res = await get(app, `/api/builds/${job.id}/iso`);
    expect(res.statusCode).toBe(409);
    gated.open();
  });

  it('downloads the ISO of a finished build', async () => {
    const { app, runner } = setup();
    const job = (await post(app, '/api/builds', blueprint())).json() as Job;
    await runner.whenIdle();
    const res = await get(app, `/api/builds/${job.id}/iso`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('ISO');
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="distro-forge-amd64.iso"',
    );
  });

  it('returns 404 for an unknown job', async () => {
    const { app } = setup();
    expect(
      (await get(app, '/api/builds/00000000-0000-4000-8000-000000000000/iso')).statusCode,
    ).toBe(404);
  });
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

describe('GET /api/builds/:id/boot/:file', () => {
  it('serves the screenshot and the whole serial log of a boot test that gave up', async () => {
    const serial = Array.from({ length: 80 }, (_, i) => `serial line ${i + 1}`).join('\n');
    const { app, runner } = setup({
      test: async (opts) => {
        mkdirSync(opts.workDir, { recursive: true });
        writeFileSync(join(opts.workDir, 'serial.log'), serial);
        writeFileSync(join(opts.workDir, 'screenshot.png'), PNG);
        return {
          ok: false,
          reason: 'timeout',
          serialLog: serial,
          screenshotPath: join(opts.workDir, 'screenshot.png'),
        };
      },
    });
    const job = (await post(app, '/api/builds', blueprint())).json() as Job;
    await runner.whenIdle();
    const shot = await get(app, `/api/builds/${job.id}/boot/screenshot.png`);
    expect(shot.statusCode).toBe(200);
    expect(shot.headers['content-type']).toBe('image/png');
    expect(shot.rawPayload.equals(PNG)).toBe(true);
    const log = await get(app, `/api/builds/${job.id}/boot/serial.log`);
    expect(log.statusCode).toBe(200);
    expect(log.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(log.body).toBe(serial);
  });

  it('returns 404 for a file the boot test did not leave, another file name or an unknown build', async () => {
    const { app, runner } = setup();
    const job = (await post(app, '/api/builds', blueprint())).json() as Job;
    await runner.whenIdle();
    expect((await get(app, `/api/builds/${job.id}/boot/screenshot.png`)).statusCode).toBe(404);
    expect((await get(app, `/api/builds/${job.id}/boot/..%2Fjob.json`)).statusCode).toBe(404);
    expect((await get(app, `/api/builds/${job.id}/boot/job.json`)).statusCode).toBe(404);
    expect(
      (await get(app, '/api/builds/00000000-0000-4000-8000-000000000000/boot/serial.log'))
        .statusCode,
    ).toBe(404);
  });
});

describe('DELETE /api/builds/:id', () => {
  it('deletes a finished build with its ISO, log and files, through podman unshare', async () => {
    const { app, store, runner, dataDir } = setup();
    const job = (await post(app, '/api/builds', blueprint())).json() as Job;
    await runner.whenIdle();
    const dir = join(dataDir, 'jobs', job.id);
    mkdirSync(join(dir, 'work', 'chroot'), { recursive: true });
    const res = await remove(app, `/api/builds/${job.id}`);
    expect(res.statusCode).toBe(204);
    expect(existsSync(dir)).toBe(false);
    expect(await store.list()).toEqual([]);
    expect((await get(app, `/api/builds/${job.id}`)).statusCode).toBe(404);
    expect(readFileSync(process.env.FAKE_PODMAN_LOG ?? '', 'utf8')).toContain(
      `unshare rm -rf ${dir}`,
    );
  });

  it('refuses to delete a build that is queued or running, so it has to be cancelled first', async () => {
    const gated = gatedBuild();
    const { app, store } = setup({ build: gated.build });
    const running = (await post(app, '/api/builds', blueprint())).json() as Job;
    const queued = (await post(app, '/api/builds', blueprint())).json() as Job;
    await vi.waitFor(async () => expect((await store.get(running.id))?.state).toBe('building'));
    for (const job of [running, queued]) {
      const res = await remove(app, `/api/builds/${job.id}`);
      expect(res.statusCode).toBe(409);
      expect(await store.get(job.id)).toBeDefined();
    }
    gated.open();
  });

  it('keeps the build and says why when its files cannot be removed', async () => {
    const { app, store, runner } = setup();
    const job = (await post(app, '/api/builds', blueprint())).json() as Job;
    await runner.whenIdle();
    vi.stubEnv('FAKE_PODMAN_FAIL', '1');
    const res = await remove(app, `/api/builds/${job.id}`);
    vi.unstubAllEnvs();
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: expect.stringMatching(/fake podman failure/) });
    expect(await store.get(job.id)).toBeDefined();
  });

  it('returns 404 for an unknown build', async () => {
    const { app } = setup();
    expect((await remove(app, '/api/builds/00000000-0000-4000-8000-000000000000')).statusCode).toBe(
      404,
    );
  });
});

describe('POST /api/builds/:id/cancel', () => {
  it('cancels a running build with 202', async () => {
    const gated = gatedBuild();
    const { app, store, runner } = setup({ build: gated.build });
    const job = (await post(app, '/api/builds', blueprint())).json() as Job;
    await vi.waitFor(async () => expect((await store.readLog(job.id)).length).toBe(2));
    const res = await post(app, `/api/builds/${job.id}/cancel`);
    expect(res.statusCode).toBe(202);
    await runner.whenIdle();
    expect((await store.get(job.id))?.state).toBe('cancelled');
  });

  it('returns 409 for a finished build and 404 for an unknown one', async () => {
    const { app, runner } = setup();
    const job = (await post(app, '/api/builds', blueprint())).json() as Job;
    await runner.whenIdle();
    expect((await post(app, `/api/builds/${job.id}/cancel`)).statusCode).toBe(409);
    expect(
      (await post(app, '/api/builds/00000000-0000-4000-8000-000000000000/cancel')).statusCode,
    ).toBe(404);
  });
});

describe('GET /api/doctor', () => {
  it('returns the doctor checks for the data directory of the store', async () => {
    const calls: unknown[][] = [];
    const doctor: typeof runDoctor = async (...args) => {
      calls.push(args);
      return [{ id: 'kvm', ok: false, hint: 'enable it' }];
    };
    const { app, dataDir } = setup({ doctor });
    const res = await get(app, '/api/doctor');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([{ id: 'kvm', ok: false, hint: 'enable it' }]);
    expect(calls).toEqual([[undefined, { dataDir }]]);
  });
});

describe('WebSocket /api/builds/:id/events', () => {
  it('sends the log history first and then the live events', async () => {
    const gated = gatedBuild();
    const ctx = setup({ build: gated.build });
    const job = (await post(ctx.app, '/api/builds', blueprint())).json() as Job;
    await vi.waitFor(async () => expect((await ctx.store.readLog(job.id)).length).toBe(2));
    const { messages } = await connect(ctx, job.id);
    await vi.waitFor(() => expect(messages).toHaveLength(3));
    gated.open();
    await ctx.runner.whenIdle();
    const isoPath = join(ctx.store.paths(job.id).out, 'distro-forge-amd64.iso');
    await vi.waitFor(() => expect(messages.at(-1)).toEqual({ type: 'state', state: 'done' }));
    expect(messages).toEqual([
      { type: 'log', line: 'one', seq: 1 },
      { type: 'log', line: 'two', seq: 2 },
      { type: 'state', state: 'building' },
      { type: 'log', line: 'three', seq: 3 },
      { type: 'state', state: 'testing' },
      { type: 'done', isoPath },
      { type: 'state', state: 'done' },
    ]);
  });

  it('never repeats a line that was logged while the history was being read', async () => {
    const gated = gatedBuild();
    const ctx = setup({ build: gated.build });
    const job = (await post(ctx.app, '/api/builds', blueprint())).json() as Job;
    await vi.waitFor(async () => expect((await ctx.store.readLog(job.id)).length).toBe(2));
    const readLog = ctx.store.readLog.bind(ctx.store);
    let raced = false;
    vi.spyOn(ctx.store, 'readLog').mockImplementation(async (id) => {
      if (!raced) {
        raced = true;
        const logged = new Promise<void>((resolve) => {
          const stop = ctx.runner.subscribe(id, (event) => {
            if (event.type === 'log' && event.line === 'three') {
              stop();
              resolve();
            }
          });
        });
        gated.open();
        await logged;
      }
      return readLog(id);
    });
    const { messages } = await connect(ctx, job.id);
    await ctx.runner.whenIdle();
    await vi.waitFor(() => expect(messages.at(-1)).toEqual({ type: 'state', state: 'done' }));
    const lines = messages.flatMap((message) => (message.type === 'log' ? [message.line] : []));
    expect(lines).toEqual(['one', 'two', 'three']);
  });

  it('sends the history and the final result of a finished build', async () => {
    const ctx = setup({ build: isoBuild(['a', 'b']) });
    const job = (await post(ctx.app, '/api/builds', blueprint())).json() as Job;
    await ctx.runner.whenIdle();
    const { messages } = await connect(ctx, job.id);
    const isoPath = join(ctx.store.paths(job.id).out, 'distro-forge-amd64.iso');
    await vi.waitFor(() => expect(messages).toHaveLength(4));
    expect(messages).toEqual([
      { type: 'log', line: 'a', seq: 1 },
      { type: 'log', line: 'b', seq: 2 },
      { type: 'done', isoPath },
      { type: 'state', state: 'done' },
    ]);
  });

  it('sends the phase, tail and reason of a build interrupted by a restart', async () => {
    const ctx = setup();
    const job = await ctx.store.create(blueprint());
    await ctx.store.appendLog(job.id, 'lb chroot');
    await ctx.store.update({ ...job, state: 'building' });
    await ctx.store.recoverInterrupted();
    const { messages } = await connect(ctx, job.id);
    await vi.waitFor(() => expect(messages.at(-1)).toEqual({ type: 'state', state: 'failed' }));
    const tail = [
      'lb chroot',
      'distro-forge: interrupted while building because the server stopped',
    ];
    expect(messages).toEqual([
      { type: 'log', line: tail[0], seq: 1 },
      { type: 'log', line: tail[1], seq: 2 },
      { type: 'error', phase: 'building', tail, reason: 'interrupted' },
      { type: 'state', state: 'failed' },
    ]);
  });

  it('refuses to connect to an unknown build', async () => {
    const ctx = setup();
    await expect(connect(ctx, '00000000-0000-4000-8000-000000000000')).rejects.toThrow(/404/);
  });

  it('refuses a connection from another origin', async () => {
    const ctx = setup();
    const job = await ctx.store.create(blueprint());
    await expect(connect(ctx, job.id, { origin: 'http://evil.example' })).rejects.toThrow(/403/);
    const { messages } = await connect(ctx, job.id, { origin: 'http://localhost:4173' });
    await vi.waitFor(() => expect(messages).toEqual([{ type: 'state', state: 'queued' }]));
  });
});

describe('local-only access', () => {
  it('answers only requests addressed to localhost', async () => {
    const { app } = setup();
    for (const host of ['localhost', 'localhost:5173', '127.0.0.1:8080', '[::1]:8080']) {
      expect((await get(app, '/api/builds', { host })).statusCode).toBe(200);
    }
    for (const host of ['evil.example', 'evil.example:4173', '192.168.1.20:4173']) {
      expect((await get(app, '/api/builds', { host })).statusCode).toBe(403);
    }
  });

  it('refuses requests sent by a page from another origin', async () => {
    const { app, store } = setup();
    const res = await post(app, '/api/builds', blueprint(), { origin: 'http://evil.example' });
    expect(res.statusCode).toBe(403);
    expect(await store.list()).toEqual([]);
    expect(
      (await post(app, '/api/builds', blueprint(), { origin: 'http://localhost:4173' })).statusCode,
    ).toBe(201);
  });

  it('refuses requests another site makes without an Origin header, such as an image, before any work', async () => {
    const { app, fetchCalls } = setup();
    const res = await get(app, '/api/packages?q=vim&release=forky', {
      'sec-fetch-site': 'cross-site',
    });
    expect(res.statusCode).toBe(403);
    expect(fetchCalls).toEqual([]);
    expect((await get(app, '/api/builds', { 'sec-fetch-site': 'same-site' })).statusCode).toBe(403);
    for (const site of ['same-origin', 'none']) {
      expect((await get(app, '/api/builds', { 'sec-fetch-site': site })).statusCode).toBe(200);
    }
  });
});
