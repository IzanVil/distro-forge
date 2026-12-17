import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const LOCK_FILE = 'server.lock';

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function livingHolder(lock: string): Promise<number | undefined> {
  try {
    const pid = Number.parseInt((await readFile(lock, 'utf8')).split(' ')[0] ?? '', 10);
    return pid > 0 && running(pid) ? pid : undefined;
  } catch {
    return undefined;
  }
}

export async function lockDataDir(dataDir: string): Promise<() => Promise<void>> {
  await mkdir(dataDir, { recursive: true });
  const lock = join(dataDir, LOCK_FILE);
  const token = `${process.pid} ${randomUUID()}`;
  const draft = `${lock}.${randomUUID()}`;
  await writeFile(draft, token);
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await link(draft, lock);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const holder = await livingHolder(lock);
        if (holder !== undefined || attempt > 0) {
          const who = holder === undefined ? '' : ` (process ${holder})`;
          throw new Error(
            `Distro Forge is already running with the data directory ${dataDir}${who}. If it is not, delete ${lock}.`,
          );
        }
        await unlink(lock).catch(() => undefined);
      }
    }
  } finally {
    await unlink(draft).catch(() => undefined);
  }
  return async () => {
    try {
      if ((await readFile(lock, 'utf8')) === token) await unlink(lock);
    } catch {
      return;
    }
  };
}
