import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { runBuild } from '../packages/builder/dist/index.js';
import { generateTree } from '../packages/core/dist/index.js';
import {
  createApp,
  JobRunner,
  JobStore,
  PackageIndex,
  resolveDataDir,
  runDoctor,
  validateScripts,
} from '../packages/server/dist/index.js';
import { bootTest } from '../packages/tester/dist/index.js';

const root = resolve(import.meta.dirname, '..');
const port = Number.parseInt(process.env.DISTRO_FORGE_API_PORT ?? '8484', 10);
const dataDir = resolveDataDir();

const store = new JobStore(dataDir);
await store.recoverInterrupted();
const runner = new JobRunner({ store, generate: generateTree, build: runBuild, test: bootTest, dataDir });
const index = new PackageIndex({
  cacheDir: join(dataDir, 'package-index'),
  mirror: 'http://deb.debian.org/debian',
  release: 'trixie',
});
const app = createApp({ store, runner, index, doctor: runDoctor, validateScripts });
await app.listen({ host: '127.0.0.1', port });
for (const job of (await store.list()).reverse()) {
  if (job.state === 'queued') runner.enqueue(job.id);
}
console.log(`Distro Forge API on http://127.0.0.1:${port}, data in ${dataDir}`);

const vite = spawn(join(root, 'packages/web/node_modules/.bin/vite'), [], {
  cwd: join(root, 'packages/web'),
  stdio: 'inherit',
  env: { ...process.env, DISTRO_FORGE_API_PORT: String(port) },
});

let stopping = false;
async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  vite.kill('SIGTERM');
  await app.close();
  process.exit(code);
}

vite.on('exit', (code) => void stop(code ?? 0));
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));
