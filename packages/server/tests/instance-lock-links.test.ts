import { readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { lockDataDir } from '../src/instance-lock.js';
import { tempDir } from './helpers.js';

const failure = vi.hoisted(() => ({ code: undefined as string | undefined }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    link: async (existing: string, created: string) => {
      if (failure.code !== undefined)
        throw Object.assign(new Error(`${failure.code}: link`), { code: failure.code });
      return actual.link(existing, created);
    },
  };
});

describe('lockDataDir on a file system without links', () => {
  it.each(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])(
    'says what is wrong when linking fails with %s',
    async (code) => {
      const dataDir = tempDir();
      failure.code = code;
      try {
        await expect(lockDataDir(dataDir)).rejects.toThrow(
          `The data directory ${dataDir} is on a file system that cannot hold links, such as exFAT or FAT, and Distro Forge cannot build there. Set DISTRO_FORGE_DATA to a folder on a Linux file system.`,
        );
      } finally {
        failure.code = undefined;
      }
      expect(readdirSync(dataDir)).toEqual([]);
    },
  );

  it('still reports any other linking error as it is', async () => {
    failure.code = 'EIO';
    try {
      await expect(lockDataDir(tempDir())).rejects.toThrow('EIO: link');
    } finally {
      failure.code = undefined;
    }
  });
});
