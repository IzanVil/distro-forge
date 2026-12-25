import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { execa } from 'execa';

export interface BootTestOptions {
  isoPath: string;
  marker: string;
  timeoutMs: number;
  qemuBin?: string;
  workDir: string;
  kvm?: boolean;
  signal?: AbortSignal;
}

export type BootTestResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'timeout' | 'qemu-error' | 'cancelled';
      serialLog: string;
      screenshotPath?: string;
      qemuOutput?: string;
    };

const POLL_MS = 200;
const QMP_TIMEOUT_MS = 3000;
const KILL_GRACE_MS = 3000;

async function kvmAvailable(): Promise<boolean> {
  try {
    await access('/dev/kvm', constants.R_OK | constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

function qmpCommand(socketPath: string, commands: object[]): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection(socketPath);
    const pending = [{ execute: 'qmp_capabilities' }, ...commands];
    let buffer = '';
    let greeted = false;
    const finish = (ok: boolean): void => {
      clearTimeout(timer);
      socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), QMP_TIMEOUT_MS);
    const sendNext = (): void => {
      const next = pending.shift();
      if (next === undefined) finish(true);
      else socket.write(`${JSON.stringify(next)}\n`);
    };
    socket.on('error', () => finish(false));
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const message = JSON.parse(buffer.slice(0, newline)) as {
          QMP?: unknown;
          return?: unknown;
          error?: unknown;
        };
        buffer = buffer.slice(newline + 1);
        if (message.error !== undefined) {
          finish(false);
          return;
        }
        if (message.QMP !== undefined && !greeted) {
          greeted = true;
          sendNext();
        } else if (message.return !== undefined) {
          sendNext();
        }
        newline = buffer.indexOf('\n');
      }
    });
  });
}

async function screenshot(socketPath: string, target: string): Promise<string | undefined> {
  const done = await qmpCommand(socketPath, [
    { execute: 'screendump', arguments: { filename: target, format: 'png' } },
  ]);
  if (!done) return undefined;
  try {
    return (await stat(target)).size > 0 ? target : undefined;
  } catch {
    return undefined;
  }
}

export async function bootTest(opts: BootTestOptions): Promise<BootTestResult> {
  await mkdir(opts.workDir, { recursive: true });
  const serialPath = join(opts.workDir, 'serial.log');
  const screenshotPath = join(opts.workDir, 'screenshot.png');
  const qmpPath = join(tmpdir(), `distro-forge-qmp-${randomUUID()}.sock`);
  await rm(serialPath, { force: true });
  await rm(screenshotPath, { force: true });
  if (opts.signal?.aborted) return { ok: false, reason: 'cancelled', serialLog: '' };

  const useKvm = opts.kvm ?? (await kvmAvailable());
  const args = [
    ...(useKvm ? ['-enable-kvm', '-cpu', 'host'] : []),
    '-m',
    '2048',
    '-smp',
    '2',
    '-cdrom',
    opts.isoPath,
    '-boot',
    'd',
    '-display',
    'none',
    '-serial',
    `file:${serialPath}`,
    '-qmp',
    `unix:${qmpPath},server,nowait`,
    '-no-reboot',
    '-run-with',
    'exit-with-parent=on',
  ];

  const qemu = execa(opts.qemuBin ?? 'qemu-system-x86_64', args, {
    reject: false,
    stdin: 'ignore',
    all: true,
    forceKillAfterDelay: KILL_GRACE_MS,
  });
  let exited = false;
  void qemu.then(() => {
    exited = true;
  });

  const stop = async (): Promise<void> => {
    if (!exited) qemu.kill('SIGTERM');
    await qemu;
    await rm(qmpPath, { force: true });
  };

  try {
    const deadline = performance.now() + opts.timeoutMs;
    for (;;) {
      if (opts.signal?.aborted)
        return { ok: false, reason: 'cancelled', serialLog: await readText(serialPath) };
      if ((await readText(serialPath)).includes(opts.marker)) return { ok: true };
      if (exited) {
        const result = await qemu;
        const serialLog = await readText(serialPath);
        if (serialLog.includes(opts.marker)) return { ok: true };
        return { ok: false, reason: 'qemu-error', serialLog, qemuOutput: result.all ?? '' };
      }
      if (performance.now() >= deadline) {
        const shot = await screenshot(qmpPath, screenshotPath);
        const serialLog = await readText(serialPath);
        return shot === undefined
          ? { ok: false, reason: 'timeout', serialLog }
          : { ok: false, reason: 'timeout', serialLog, screenshotPath: shot };
      }
      await delay(POLL_MS);
    }
  } finally {
    await stop();
  }
}
