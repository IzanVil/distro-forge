import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Blueprint } from '@distro-forge/core';
import { trimTrailingSlashes } from './trim-slashes.js';

export function buildCacheDir(dataDir: string, base: Blueprint['base']): string {
  const mirror = trimTrailingSlashes(base.mirror);
  const digest = createHash('sha256')
    .update(JSON.stringify([base.release, base.arch, mirror]))
    .digest('hex')
    .slice(0, 12);
  const label = `${base.release}-${base.arch}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  return join(dataDir, 'cache', `${label}-${digest}`);
}
