import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { type Job, resolveDataDir, start } from '../packages/server/dist/index.js';
import {
  type CatalogEntry,
  type Git,
  type Manifest,
  manifestProblems,
  sha256,
  sourceProblems,
  sourceTree,
  withoutResult,
  withResult,
} from './recipe-manifest.ts';

const POLL_MS = 2000;
const root = resolve(import.meta.dirname, '..');
const folder = join(root, 'recipes');
const manifestPath = join(folder, 'manifest.json');

const git: Git = (args) => {
  const { status, stdout } = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return { status: status ?? 1, stdout: stdout ?? '' };
};

const recipeText = (id: string): string => readFileSync(join(folder, `${id}.json`), 'utf8');
const readManifest = (): Manifest => JSON.parse(readFileSync(manifestPath, 'utf8'));
const saveManifest = (manifest: Manifest): void =>
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

function stopWith(problems: string[]): never {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { check: { type: 'boolean' }, keep: { type: 'boolean' } },
});
const catalog = JSON.parse(readFileSync(join(folder, 'catalog.json'), 'utf8')) as CatalogEntry[];
const known = catalog.map((entry) => entry.id);

if (values.check) {
  const manifest = readManifest();
  const problems = [
    ...known.filter((id) => manifest.recipes[id] === undefined).map((id) => `${id} is not tested`),
    ...manifestProblems(manifest, Object.fromEntries(known.map((id) => [id, recipeText(id)]))),
    ...sourceProblems(manifest, git),
  ];
  if (problems.length > 0) stopWith(problems);
  console.log(`${known.length} recipes are tested with the code of their version`);
  process.exit(0);
}

const unknown = positionals.filter((id) => !known.includes(id));
if (unknown.length > 0) stopWith(unknown.map((id) => `there is no recipe ${id}`));
const source = sourceTree(git);
if ('problem' in source) stopWith([source.problem]);
const { tree } = source;

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  version: string;
};
const dataDir = join(resolveDataDir(), 'recipes');
const server = await start({ port: 0, dataDir });
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    void server.stop().then(() => process.exit(130));
  });
}

async function build(id: string, text: string): Promise<Job> {
  const created = await fetch(`${server.url}/api/builds`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: text,
  });
  if (!created.ok) throw new Error(await created.text());
  let job = (await created.json()) as Job;
  console.log(`${id}: build ${job.id}`);
  let state = '';
  while (!['done', 'failed', 'cancelled'].includes(job.state)) {
    if (job.state !== state) console.log(`${new Date().toISOString()} ${id}: ${job.state}`);
    state = job.state;
    await delay(POLL_MS);
    job = (await (await fetch(`${server.url}/api/builds/${job.id}`)).json()) as Job;
  }
  return job;
}

async function test(id: string): Promise<void> {
  const text = recipeText(id);
  saveManifest(withoutResult(readManifest(), id));
  const job = await build(id, text);
  if (job.state !== 'done' || job.isoPath === undefined)
    throw new Error([`${job.state} in ${job.error?.phase}`, ...(job.error?.tail ?? [])].join('\n'));
  const isoBytes = (await stat(job.isoPath)).size;
  const testedOn = new Date().toISOString().slice(0, 10);
  const result = { sha256: sha256(text), version, source: tree, testedOn, isoBytes };
  saveManifest(withResult(readManifest(), id, result));
  console.log(`${new Date().toISOString()} ${id}: built and boot-tested, ${isoBytes} bytes`);
  if (values.keep) return;
  const removed = await fetch(`${server.url}/api/builds/${job.id}`, { method: 'DELETE' });
  if (!removed.ok) console.error(`${id}: its build could not be removed: ${await removed.text()}`);
}

const failed: string[] = [];
for (const id of positionals.length > 0 ? positionals : known) {
  try {
    await test(id);
  } catch (error) {
    if (stopping) break;
    failed.push(id);
    console.error(`${id}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (!stopping) {
  await server.stop();
  console.log(`data kept in ${dataDir}; remove it with: podman unshare rm -rf ${dataDir}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
