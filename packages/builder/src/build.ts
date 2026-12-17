import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ConfigTree, isExecutablePath } from '@distro-forge/core';
import { execa } from 'execa';
import { type BuildEvent, type BuildPhase, isLaterPhase, phaseFromLine } from './events.js';

export interface BuildOptions {
  workDir: string;
  cacheDir: string;
  id?: string;
  image?: string;
  lbCommand?: string[];
  podmanBin?: string;
  signal?: AbortSignal;
}

export const CONTAINER_PREFIX = 'distro-forge-build-';
export const CONTAINERFILE = fileURLToPath(new URL('../containers/Containerfile', import.meta.url));
export const DEFAULT_IMAGE = `localhost/distro-forge-builder:${createHash('sha256').update(readFileSync(CONTAINERFILE)).digest('hex').slice(0, 12)}`;

const TAIL_LINES = 50;
const IMAGE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const KILL_GRACE_MS = 5000;
const SHARED_CACHE_MOUNT = '/cache';

const CHROOT_DEVICES = 'null zero full random urandom tty';

const CHROOT_WRAPPER = [
  '#!/bin/sh',
  'case "$1" in -*|"") exec /usr/sbin/chroot "$@" ;; esac',
  `exec unshare --mount --propagation=private sh -c 'mkdir -p "$1/dev" && for d in ${CHROOT_DEVICES}; do { [ -e "$1/dev/$d" ] || touch "$1/dev/$d"; } && mount --bind "/dev/$d" "$1/dev/$d" || exit 1; done; exec /usr/sbin/chroot "$@"' chroot "$@"`,
];

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function containerScript(sharedCache: string): string {
  const shared = shellQuote(sharedCache);
  const wrapper = CHROOT_WRAPPER.map(shellQuote).join(' ');
  return [
    'exec 2>&1',
    "trap 'abandoned=1' USR1",
    'exec 3<&0 </dev/null',
    '( cat <&3 >/dev/null; [ "$$" != 1 ] || { kill -USR1 $$; kill -KILL -$$; } ) & exec 3<&-',
    `devices() { mkdir -p local/bin && printf '%s\\n' ${wrapper} > local/bin/chroot && chmod 755 local/bin/chroot; }`,
    `undevices() { for d in ${CHROOT_DEVICES}; do rm -f "chroot/dev/$d"; done; }`,
    `restore() { mkdir -p cache && for e in ${shared}/*; do [ -e "$e" ] || continue; case "$e" in *.saving|*.old) continue ;; esac; cp -a --reflink=auto "$e" cache/ || return 1; done; }`,
    `save() { for e in cache/*; do [ -e "$e" ] || continue; t=${shared}/"\${e#cache/}"; rm -rf "$t.saving" "$t.old" && cp -a --reflink=auto "$e" "$t.saving" && { [ ! -e "$t" ] || mv "$t" "$t.old"; } && mv "$t.saving" "$t" && rm -rf "$t.old" || rm -rf "$t.saving"; done; }`,
    `restore && lb config && lb bootstrap && devices && { lb chroot; s=$?; undevices; (exit $s); } && lb installer && lb binary`,
    'status=$?',
    '[ -n "$abandoned" ] || save',
    'exit $status',
  ].join('; ');
}

function launch(
  file: string,
  args: readonly string[],
  cwd: string,
  stdin: 'ignore' | 'pipe' = 'ignore',
) {
  return execa(file, args, { cwd, all: true, buffer: false, reject: false, detached: true, stdin });
}

type Subprocess = ReturnType<typeof launch>;

async function* outputLines(subprocess: Subprocess): AsyncGenerator<string> {
  const lines = subprocess.iterable({ from: 'all' })[Symbol.asyncIterator]();
  for (;;) {
    let next: IteratorResult<string>;
    try {
      next = await lines.next();
    } catch {
      return;
    }
    if (next.done === true) return;
    yield next.value;
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
}

async function writeTree(tree: ConfigTree, workDir: string): Promise<void> {
  const root = resolve(workDir);
  await mkdir(root, { recursive: true });
  for (const [path, content] of tree) {
    const target = resolve(root, path);
    if (!target.startsWith(`${root}${sep}`)) {
      throw new Error(`refusing to write outside the work directory: ${path}`);
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
    await chmod(target, isExecutablePath(path) ? 0o755 : 0o644);
  }
}

interface ImageInfo {
  id: string;
  created: Date;
}

async function inspectImage(podman: string, image: string): Promise<ImageInfo | undefined> {
  const result = await execa(podman, ['image', 'inspect', image], {
    reject: false,
    stdin: 'ignore',
  });
  if (result.exitCode !== 0) return undefined;
  try {
    const [info] = JSON.parse(String(result.stdout)) as { Id?: unknown; Created?: unknown }[];
    const created = new Date(typeof info?.Created === 'string' ? info.Created : '');
    if (typeof info?.Id !== 'string' || Number.isNaN(created.getTime())) return undefined;
    return { id: info.Id, created };
  } catch {
    return undefined;
  }
}

function bareId(id: string): string {
  return id.replace(/^sha256:/, '');
}

async function repositoryImages(podman: string, image: string): Promise<string[]> {
  const repository = image.replace(/:[^:/]+$/, '');
  const result = await execa(
    podman,
    ['images', '--filter', `reference=${repository}`, '--format', '{{.ID}}', '--no-trunc'],
    {
      reject: false,
      stdin: 'ignore',
    },
  );
  if (result.exitCode !== 0) return [];
  return String(result.stdout)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

async function findIso(workDir: string): Promise<string | undefined> {
  const entries = await readdir(workDir);
  const iso = entries.filter((entry) => entry.endsWith('.iso')).sort()[0];
  return iso === undefined ? undefined : resolve(workDir, iso);
}

function containerRunArgs(opts: BuildOptions, name: string, image: string): string[] {
  return [
    'run',
    '--rm',
    '--privileged',
    '--interactive',
    '--name',
    name,
    '-v',
    `${resolve(opts.workDir)}:/build:Z`,
    '-v',
    `${resolve(opts.cacheDir)}:${SHARED_CACHE_MOUNT}:z`,
    '-w',
    '/build',
    image,
    'sh',
    '-c',
    containerScript(SHARED_CACHE_MOUNT),
  ];
}

export async function* runBuild(tree: ConfigTree, opts: BuildOptions): AsyncGenerator<BuildEvent> {
  const podman = opts.podmanBin ?? 'podman';
  const image = opts.image ?? DEFAULT_IMAGE;
  const tail: string[] = [];
  let phase: BuildPhase = 'preparing';
  let cancelled = false;
  let current: Subprocess | undefined;
  let killTimer: NodeJS.Timeout | undefined;
  let containerName: string | undefined;
  let removal: Promise<unknown> | undefined;

  const remember = (line: string): void => {
    tail.push(line);
    if (tail.length > TAIL_LINES) tail.shift();
  };
  const terminate = (): void => {
    const pid = current?.pid;
    if (pid === undefined) return;
    signalGroup(pid, 'SIGTERM');
    killTimer = setTimeout(() => signalGroup(pid, 'SIGKILL'), KILL_GRACE_MS);
    killTimer.unref();
  };
  const finish = async (subprocess: Subprocess) => {
    const result = await subprocess;
    clearTimeout(killTimer);
    current = undefined;
    if (result.exitCode === undefined && !cancelled) remember(`E: ${result.shortMessage}`);
    return result;
  };
  const onAbort = (): void => {
    cancelled = true;
    terminate();
    if (containerName !== undefined) {
      removal = execa(podman, ['rm', '--force', '--time', '0', containerName], {
        reject: false,
        stdin: 'ignore',
      });
    }
  };
  const failed = (): BuildEvent => ({ type: 'failed', phase, tail: [...tail] });

  yield { type: 'phase', phase };
  if (opts.signal?.aborted) {
    yield { type: 'cancelled' };
    return;
  }
  opts.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    try {
      await writeTree(tree, opts.workDir);
      await mkdir(opts.cacheDir, { recursive: true });
    } catch (error) {
      remember(`E: ${error instanceof Error ? error.message : String(error)}`);
      yield failed();
      return;
    }

    let command = opts.lbCommand;
    if (command === undefined) {
      const existing = await inspectImage(podman, image);
      const stale =
        existing !== undefined && Date.now() - existing.created.getTime() > IMAGE_MAX_AGE_MS;
      if (!cancelled && (existing === undefined || stale)) {
        const replaced = await repositoryImages(podman, image);
        current = launch(
          podman,
          [
            'build',
            '--pull=always',
            '--no-cache',
            '-t',
            image,
            '-f',
            CONTAINERFILE,
            dirname(CONTAINERFILE),
          ],
          opts.workDir,
        );
        for await (const line of outputLines(current)) {
          remember(line);
          yield { type: 'log', line };
        }
        const built = await finish(current);
        if (!cancelled && built.exitCode !== 0) {
          if (existing === undefined) {
            yield failed();
            return;
          }
          const line = `W: The build image could not be refreshed, so this build uses the one from ${existing.created.toISOString().slice(0, 10)}.`;
          remember(line);
          yield { type: 'log', line };
        } else if (!cancelled) {
          const fresh = await inspectImage(podman, image);
          for (const id of replaced) {
            if (fresh !== undefined && bareId(id) !== bareId(fresh.id)) {
              await execa(podman, ['rmi', id], { reject: false, stdin: 'ignore' });
            }
          }
        }
      }
      if (cancelled) {
        yield { type: 'cancelled' };
        return;
      }
      containerName = `${CONTAINER_PREFIX}${opts.id ?? randomUUID()}`;
      command = [podman, ...containerRunArgs(opts, containerName, image)];
    }

    const [file, ...args] = command;
    if (file === undefined) throw new Error('lbCommand must not be empty');
    current = launch(file, args, opts.workDir, 'pipe');
    for await (const line of outputLines(current)) {
      remember(line);
      const next = phaseFromLine(line);
      if (next !== undefined && isLaterPhase(next, phase)) {
        phase = next;
        yield { type: 'phase', phase };
      }
      yield { type: 'log', line };
    }
    const result = await finish(current);

    if (cancelled) {
      await removal;
      yield { type: 'cancelled' };
      return;
    }
    if (result.exitCode !== 0) {
      yield failed();
      return;
    }
    const isoPath = await findIso(opts.workDir);
    if (isoPath === undefined) {
      phase = 'packaging';
      remember('E: live-build finished without producing an ISO image');
      yield failed();
      return;
    }
    yield { type: 'done', isoPath };
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    if (current !== undefined) {
      terminate();
      if (containerName !== undefined) {
        removal ??= execa(podman, ['rm', '--force', '--time', '0', containerName], {
          reject: false,
          stdin: 'ignore',
        });
        await removal;
      }
    }
  }
}
