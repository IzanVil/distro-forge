import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { resolveDataDir, start } from '../packages/server/dist/index.js';

const root = resolve(import.meta.dirname, '..');
const port = Number.parseInt(process.env.DISTRO_FORGE_API_PORT ?? '8484', 10);
const dataDir = resolveDataDir();

const started = await start({ port, dataDir });
console.log(`Distro Forge API on ${started.url}, data in ${dataDir}`);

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
  await started.stop();
  process.exit(code);
}

vite.on('exit', (code) => void stop(code ?? 0));
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));
