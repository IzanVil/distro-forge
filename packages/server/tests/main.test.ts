import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultBlueprint } from '@distro-forge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WEB_DIR,
  isEntryPoint,
  portFromEnv,
  type Started,
  start,
  stopOnSignals,
} from '../src/main.js';
import { JobStore } from '../src/store.js';
import { FAKE_PODMAN, fakePodmanLog, tempDir } from './helpers.js';

const INDEX_HTML =
  '<!doctype html><html><head><title>Distro Forge</title></head><body><div id="root"></div></body></html>';

function webDir(): string {
  const dir = tempDir('distro-forge-web-');
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), INDEX_HTML);
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log("app");');
  return dir;
}

function getWithHost(url: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

let started: Started | undefined;

async function launch(options: Partial<Parameters<typeof start>[0]> = {}): Promise<Started> {
  fakePodmanLog();
  started = await start({
    port: 0,
    dataDir: tempDir(),
    webDir: webDir(),
    podmanBin: FAKE_PODMAN,
    ...options,
  });
  return started;
}

afterEach(async () => {
  await started?.stop();
  started = undefined;
  vi.unstubAllEnvs();
});

describe('start', () => {
  it('serves the built web interface at / and the API under /api on 127.0.0.1', async () => {
    const { url } = await launch();
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const page = await fetch(`${url}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toBe(INDEX_HTML);
    const asset = await fetch(`${url}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe('console.log("app");');
    const doctor = await fetch(`${url}/api/doctor`);
    expect(doctor.status).toBe(200);
    expect(Array.isArray(await doctor.json())).toBe(true);
  });

  it('answers the web interface only when it is addressed as this computer', async () => {
    const { url } = await launch();
    const port = new URL(url).port;
    expect(await getWithHost(`${url}/`, `localhost:${port}`)).toBe(200);
    expect(await getWithHost(`${url}/`, `evil.example:${port}`)).toBe(403);
  });

  it('marks the builds the stopped server left running as interrupted before answering', async () => {
    const dataDir = tempDir();
    const store = new JobStore(dataDir, { podmanBin: FAKE_PODMAN });
    const job = await store.create(defaultBlueprint());
    await store.update({ ...job, state: 'building' });
    const { url } = await launch({ dataDir });
    const recovered = (await (await fetch(`${url}/api/builds/${job.id}`)).json()) as {
      state: string;
      error?: { reason?: string };
    };
    expect(recovered.state).toBe('failed');
    expect(recovered.error?.reason).toBe('interrupted');
  });

  it('refuses a second start on the same data directory and leaves the running builds of the first alone', async () => {
    const dataDir = tempDir();
    await launch({ dataDir });
    const store = new JobStore(dataDir, { podmanBin: FAKE_PODMAN });
    const job = await store.create(defaultBlueprint());
    await store.update({ ...job, state: 'building' });
    await expect(
      start({ port: 0, dataDir, webDir: webDir(), podmanBin: FAKE_PODMAN }),
    ).rejects.toThrow(
      `Distro Forge is already running with the data directory ${dataDir} (process ${process.pid}).`,
    );
    expect((await store.get(job.id))?.state).toBe('building');
  });

  it('starts again on the same data directory once the first has stopped', async () => {
    const dataDir = tempDir();
    const first = await launch({ dataDir });
    await first.stop();
    const second = await launch({ dataDir });
    expect((await fetch(`${second.url}/api/builds`)).status).toBe(200);
  });

  it('frees the data directory when it cannot listen, so a later start works', async () => {
    const dataDir = tempDir();
    const busy = await launch();
    const port = Number(new URL(busy.url).port);
    await expect(
      start({ port, dataDir, webDir: webDir(), podmanBin: FAKE_PODMAN }),
    ).rejects.toThrow('already in use');
    const later = await start({ port: 0, dataDir, webDir: webDir(), podmanBin: FAKE_PODMAN });
    await later.stop();
  });

  it('says how to choose another port when its port is taken', async () => {
    const busy = await launch();
    const port = Number(new URL(busy.url).port);
    await expect(
      start({ port, dataDir: tempDir(), webDir: webDir(), podmanBin: FAKE_PODMAN }),
    ).rejects.toThrow(
      `Port ${port} is already in use by another program. Stop it or choose another port, for example DISTRO_FORGE_PORT=${port + 1} pnpm start.`,
    );
  });

  it('builds the jobs left queued, oldest first', async () => {
    const dataDir = tempDir();
    const store = new JobStore(dataDir, { podmanBin: FAKE_PODMAN });
    const older = await store.create(defaultBlueprint());
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newer = await store.create(defaultBlueprint());
    const podman = join(tempDir('distro-forge-podman-'), 'podman');
    writeFileSync(
      podman,
      '#!/bin/sh\nprintf \'%s %s\\n\' "$PWD" "$*" >> "$FAKE_PODMAN_LOG"\nexit 125\n',
    );
    chmodSync(podman, 0o755);
    const log = fakePodmanLog();
    started = await start({ port: 0, dataDir, webDir: webDir(), podmanBin: podman });
    await vi.waitFor(
      async () => {
        expect((await store.get(older.id))?.state).toBe('failed');
        expect((await store.get(newer.id))?.state).toBe('failed');
      },
      { timeout: 10_000 },
    );
    const builtIn = readFileSync(log, 'utf8')
      .split('\n')
      .filter((line) => line.split(' ')[1] === 'build')
      .map((line) => line.split(' ')[0]);
    expect(builtIn).toEqual([store.paths(older.id).work, store.paths(newer.id).work]);
  });

  it('opens the browser at its address once it is listening', async () => {
    const open = vi.fn<(url: string) => void>();
    const { url } = await launch({ open });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(url);
    expect((await fetch(`${url}/`)).status).toBe(200);
  });

  it('refuses to start when the web interface has not been built', async () => {
    const dir = tempDir('distro-forge-web-');
    await expect(
      start({ port: 0, dataDir: tempDir(), webDir: dir, podmanBin: FAKE_PODMAN }),
    ).rejects.toThrow(
      `The web interface is not built: ${join(dir, 'index.html')} is missing. Run pnpm build first.`,
    );
  });

  it('serves only the API when no web directory is given', async () => {
    fakePodmanLog();
    started = await start({ port: 0, dataDir: tempDir(), podmanBin: FAKE_PODMAN });
    const { url } = started;
    expect((await fetch(`${url}/`)).status).toBe(404);
    expect((await fetch(`${url}/api/builds`)).status).toBe(200);
  });

  it('stops listening when stopped', async () => {
    const { url, stop } = await launch();
    await stop();
    started = undefined;
    await expect(fetch(`${url}/api/builds`)).rejects.toThrow();
  });

  it('serves the web build of this repository by default', () => {
    expect(DEFAULT_WEB_DIR).toBe(join(import.meta.dirname, '..', '..', 'web', 'dist'));
  });
});

describe('stopOnSignals', () => {
  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'])(
    'stops the server once and exits with 0 on %s',
    async (signal) => {
      const signals = new EventEmitter();
      const stop = vi.fn(async () => {});
      const exit = vi.fn();
      stopOnSignals(stop, { signals, exit });
      signals.emit(signal);
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
      expect(stop).toHaveBeenCalledTimes(1);
    },
  );

  it('exits at once on a second signal when stopping hangs', () => {
    const signals = new EventEmitter();
    const stop = vi.fn(() => new Promise<void>(() => {}));
    const exit = vi.fn();
    stopOnSignals(stop, { signals, exit });
    signals.emit('SIGINT');
    expect(exit).not.toHaveBeenCalled();
    signals.emit('SIGINT');
    expect(exit).toHaveBeenCalledWith(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe('portFromEnv', () => {
  it('uses 8484 when DISTRO_FORGE_PORT is not set or empty', () => {
    expect(portFromEnv({})).toBe(8484);
    expect(portFromEnv({ DISTRO_FORGE_PORT: '' })).toBe(8484);
  });

  it('uses the port DISTRO_FORGE_PORT names', () => {
    expect(portFromEnv({ DISTRO_FORGE_PORT: '9000' })).toBe(9000);
  });

  it.each(['abc', '80a', '-1', '65536', '1.5'])('rejects DISTRO_FORGE_PORT=%s', (value) => {
    expect(() => portFromEnv({ DISTRO_FORGE_PORT: value })).toThrow(
      `DISTRO_FORGE_PORT must be a port number from 0 to 65535, not "${value}"`,
    );
  });
});

describe('isEntryPoint', () => {
  it('recognises the script node was started with, also through a symbolic link', () => {
    const real = join(tempDir(), 'main.js');
    writeFileSync(real, '');
    const link = join(tempDir(), 'linked-main.js');
    symlinkSync(real, link);
    expect(isEntryPoint(real, pathToFileURL(real).href)).toBe(true);
    expect(isEntryPoint(link, pathToFileURL(real).href)).toBe(true);
  });

  it('is false when node was started with another script or none', () => {
    const real = join(tempDir(), 'main.js');
    const other = join(tempDir(), 'other.js');
    writeFileSync(real, '');
    writeFileSync(other, '');
    expect(isEntryPoint(other, pathToFileURL(real).href)).toBe(false);
    expect(isEntryPoint(undefined, pathToFileURL(real).href)).toBe(false);
  });
});
