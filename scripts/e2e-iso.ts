import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runBuild } from '../packages/builder/dist/index.js';
import {
  BOOT_MARKER,
  defaultBlueprint,
  generateTree,
  parseBlueprint,
} from '../packages/core/dist/index.js';
import { buildCacheDir, resolveDataDir } from '../packages/server/dist/index.js';
import { bootTest } from '../packages/tester/dist/index.js';

const BOOT_TIMEOUT_MS = 180_000;

const root = join(resolveDataDir(), 'e2e');
const workDir = join(root, 'work');
const bootDir = join(root, 'boot');
const logPath = join(root, 'build.log');
const started = Date.now();

function clock(since = started): string {
  const seconds = Math.round((Date.now() - since) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function say(line: string): void {
  console.log(`[${clock()}] ${line}`);
}

function removeWorkDir(): void {
  if (!existsSync(workDir)) return;
  const removed = spawnSync('podman', ['unshare', 'rm', '-rf', workDir], { stdio: 'inherit' });
  if (removed.status !== 0) throw new Error(`could not remove ${workDir}`);
}

const controller = new AbortController();
process.on('SIGINT', () => controller.abort());
process.on('SIGTERM', () => controller.abort());

const draft = defaultBlueprint();
draft.name = 'Distro Forge e2e';
draft.desktop = { environment: 'none', displayManager: 'none' };
draft.firstBoot.scripts = [{ name: 'slow', content: 'sleep 900' }];
const parsed = parseBlueprint(draft);
if (!parsed.ok) {
  console.error(
    `The end-to-end Blueprint is invalid: ${parsed.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
  );
  process.exit(1);
}
const blueprint = parsed.value;

removeWorkDir();
await mkdir(workDir, { recursive: true });
const cacheDir = buildCacheDir(root, blueprint.base);
const log = createWriteStream(logPath);
say(
  `building a minimal Debian ${blueprint.base.release} ISO without a desktop, with a first-boot script that sleeps through the boot test; log in ${logPath}`,
);

let isoPath: string | undefined;
const buildStarted = Date.now();
for await (const event of runBuild(generateTree(blueprint), {
  workDir,
  cacheDir,
  id: `e2e-${randomUUID()}`,
  signal: controller.signal,
})) {
  if (event.type === 'log') log.write(`${event.line}\n`);
  else if (event.type === 'phase') say(event.phase);
  else if (event.type === 'done') isoPath = event.isoPath;
  else if (event.type === 'cancelled') {
    say('cancelled');
    process.exit(130);
  } else {
    say(`build failed in ${event.phase}:`);
    for (const line of event.tail) console.error(`  ${line}`);
    process.exit(1);
  }
}
log.end();
if (isoPath === undefined) {
  say('build failed: no ISO image');
  process.exit(1);
}
const buildTime = clock(buildStarted);
say(`built ${isoPath} in ${buildTime}; booting it in QEMU`);

const bootStarted = Date.now();
const result = await bootTest({
  isoPath,
  marker: BOOT_MARKER,
  timeoutMs: BOOT_TIMEOUT_MS,
  workDir: bootDir,
  signal: controller.signal,
});
if (!result.ok) {
  say(`boot test failed (${result.reason}); serial log and screenshot in ${bootDir}`);
  for (const line of result.serialLog
    .split(/\r?\n/)
    .filter((l) => l !== '')
    .slice(-20))
    console.error(`  ${line}`);
  process.exit(result.reason === 'cancelled' ? 130 : 1);
}
const bootTime = clock(bootStarted);
removeWorkDir();
say(
  `done: build ${buildTime}, boot ${bootTime}, total ${clock()}. Cache kept in ${cacheDir}; remove everything with: podman unshare rm -rf ${root}`,
);
