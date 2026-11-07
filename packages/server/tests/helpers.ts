import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

export const FAKE_PODMAN = fileURLToPath(new URL('./fixtures/fake-podman.sh', import.meta.url));

export function tempDir(prefix = 'distro-forge-server-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function fakePodmanLog(): string {
  const log = join(tempDir('distro-forge-podman-'), 'podman.log');
  vi.stubEnv('FAKE_PODMAN_LOG', log);
  return log;
}
