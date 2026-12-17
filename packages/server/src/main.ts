import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBuild } from '@distro-forge/builder';
import { generateTree } from '@distro-forge/core';
import { bootTest } from '@distro-forge/tester';
import fastifyStatic from '@fastify/static';
import { createApp } from './app.js';
import { resolveDataDir } from './data-dir.js';
import { runDoctor } from './doctor.js';
import { lockDataDir } from './instance-lock.js';
import { PackageIndexes } from './package-index.js';
import { JobRunner } from './runner.js';
import { validateScripts } from './scripts-check.js';
import { JobStore } from './store.js';

export const DEFAULT_PORT = 8484;
export const DEFAULT_WEB_DIR = fileURLToPath(new URL('../../web/dist', import.meta.url));

export interface StartOptions {
  port: number;
  dataDir: string;
  webDir?: string;
  podmanBin?: string;
  open?: (url: string) => void;
}

export interface Started {
  url: string;
  stop(): Promise<void>;
}

export function portFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const value = env.DISTRO_FORGE_PORT;
  if (value === undefined || value === '') return DEFAULT_PORT;
  const port = /^\d{1,5}$/.test(value) ? Number(value) : Number.NaN;
  if (!(port >= 0 && port <= 65535)) {
    throw new Error(`DISTRO_FORGE_PORT must be a port number from 0 to 65535, not "${value}"`);
  }
  return port;
}

function portTaken(error: unknown, port: number): Error | undefined {
  if ((error as { code?: unknown }).code !== 'EADDRINUSE') return undefined;
  const other = port < 65535 ? port + 1 : port - 1;
  return new Error(
    `Port ${port} is already in use by another program. Stop it or choose another port, for example DISTRO_FORGE_PORT=${other} pnpm start.`,
  );
}

export async function start(opts: StartOptions): Promise<Started> {
  if (opts.webDir !== undefined && !existsSync(join(opts.webDir, 'index.html'))) {
    throw new Error(
      `The web interface is not built: ${join(opts.webDir, 'index.html')} is missing. Run pnpm build first.`,
    );
  }
  const unlock = await lockDataDir(opts.dataDir);
  const podman = opts.podmanBin === undefined ? {} : { podmanBin: opts.podmanBin };
  const store = new JobStore(opts.dataDir, podman);
  const runner = new JobRunner({
    store,
    generate: generateTree,
    build: runBuild,
    test: bootTest,
    dataDir: opts.dataDir,
    ...podman,
  });
  const indexes = new PackageIndexes({ cacheDir: join(opts.dataDir, 'package-index') });
  const app = createApp({ store, runner, indexes, doctor: runDoctor, validateScripts });
  try {
    await store.recoverInterrupted();
    if (opts.webDir !== undefined) await app.register(fastifyStatic, { root: opts.webDir });
    await app.listen({ host: '127.0.0.1', port: opts.port });
  } catch (error) {
    await app.close();
    await unlock();
    throw portTaken(error, opts.port) ?? error;
  }
  const address = app.server.address();
  const url = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : opts.port}`;
  for (const job of (await store.list()).reverse()) {
    if (job.state === 'queued') runner.enqueue(job.id);
  }
  opts.open?.(url);
  let stopping: Promise<void> | undefined;
  const stop = async (): Promise<void> => {
    await runner.stop();
    await app.close();
    await unlock();
  };
  return { url, stop: () => (stopping ??= stop()) };
}

export function isEntryPoint(scriptPath: string | undefined, moduleUrl: string): boolean {
  if (scriptPath === undefined) return false;
  try {
    return realpathSync(scriptPath) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

export function openInBrowser(url: string): void {
  const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  child.on('error', () => console.log(`Open ${url} in your browser.`));
  child.unref();
}

export interface SignalOptions {
  signals?: Pick<NodeJS.EventEmitter, 'on'>;
  exit?: (code: number) => void;
}

export function stopOnSignals(stop: () => Promise<void>, opts: SignalOptions = {}): void {
  const signals = opts.signals ?? process;
  const exit = opts.exit ?? ((code: number) => process.exit(code));
  let stopping = false;
  const quit = (): void => {
    if (stopping) {
      exit(1);
      return;
    }
    stopping = true;
    void stop().then(() => exit(0));
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) signals.on(signal, quit);
}

async function main(): Promise<void> {
  let started: Started;
  const dataDir = resolveDataDir();
  try {
    started = await start({
      port: portFromEnv(),
      dataDir,
      webDir: DEFAULT_WEB_DIR,
      open: openInBrowser,
    });
  } catch (error) {
    console.error(
      `Distro Forge could not start: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
  console.log(
    `Distro Forge is running on ${started.url} with its data in ${dataDir}. Press Ctrl+C to stop it.`,
  );
  stopOnSignals(() => started.stop());
}

if (isEntryPoint(process.argv[1], import.meta.url)) await main();
