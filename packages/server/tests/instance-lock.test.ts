import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lockDataDir } from '../src/instance-lock.js';
import { tempDir } from './helpers.js';

function deadPid(): number {
  const pid = spawnSync('true').pid;
  if (pid === undefined) throw new Error('could not start a short-lived process');
  return pid;
}

describe('lockDataDir', () => {
  it('lets one holder at a time use a data directory', async () => {
    const dataDir = tempDir();
    const release = await lockDataDir(dataDir);
    const lock = join(dataDir, 'server.lock');
    await expect(lockDataDir(dataDir)).rejects.toThrow(
      `Distro Forge is already running with the data directory ${dataDir} (process ${process.pid}). If it is not, delete ${lock}.`,
    );
    await release();
    expect(existsSync(lock)).toBe(false);
    const again = await lockDataDir(dataDir);
    await again();
  });

  it('does not block other data directories', async () => {
    const first = await lockDataDir(tempDir());
    const second = await lockDataDir(tempDir());
    await second();
    await first();
  });

  it('creates the data directory when it does not exist yet', async () => {
    const dataDir = join(tempDir(), 'new', 'data');
    const release = await lockDataDir(dataDir);
    expect(existsSync(join(dataDir, 'server.lock'))).toBe(true);
    await release();
  });

  it('takes over a lock left by a process that no longer runs', async () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'server.lock'), `${deadPid()} stale`);
    const release = await lockDataDir(dataDir);
    expect(readFileSync(join(dataDir, 'server.lock'), 'utf8')).toMatch(
      new RegExp(`^${process.pid} `),
    );
    await release();
  });

  it('leaves no temporary files next to the lock', async () => {
    const dataDir = tempDir();
    const release = await lockDataDir(dataDir);
    await expect(lockDataDir(dataDir)).rejects.toThrow();
    expect(readdirSync(dataDir)).toEqual(['server.lock']);
    await release();
    expect(readdirSync(dataDir)).toEqual([]);
  });

  it('does not remove a lock that another holder has taken over since', async () => {
    const dataDir = tempDir();
    const release = await lockDataDir(dataDir);
    writeFileSync(join(dataDir, 'server.lock'), `${process.pid} someone-else`);
    await release();
    expect(readFileSync(join(dataDir, 'server.lock'), 'utf8')).toBe(`${process.pid} someone-else`);
  });
});
