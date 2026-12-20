import { basename, dirname, join } from 'node:path';
import { type Blueprint, defaultBlueprint } from '@distro-forge/core';
import { describe, expect, it } from 'vitest';
import { buildCacheDir } from '../src/build-cache.js';

type Base = Blueprint['base'];

function base(change: Partial<Record<keyof Base, string>> = {}): Base {
  return { ...defaultBlueprint().base, ...change } as Base;
}

describe('buildCacheDir', () => {
  it('is a directory of its own inside <dataDir>/cache', () => {
    const dir = buildCacheDir('/data', base());
    expect(dirname(dir)).toBe(join('/data', 'cache'));
    expect(basename(dir)).not.toBe('');
  });

  it('is the same directory for the same release, architecture and mirror', () => {
    expect(buildCacheDir('/data', base())).toBe(buildCacheDir('/data', base()));
  });

  it('changes with the release', () => {
    expect(buildCacheDir('/data', base({ release: 'forky' }))).not.toBe(
      buildCacheDir('/data', base({ release: 'trixie' })),
    );
  });

  it('changes with the architecture', () => {
    expect(buildCacheDir('/data', base({ arch: 'arm64' }))).not.toBe(
      buildCacheDir('/data', base({ arch: 'amd64' })),
    );
  });

  it('changes with the mirror', () => {
    expect(buildCacheDir('/data', base({ mirror: 'http://ftp.es.debian.org/debian' }))).not.toBe(
      buildCacheDir('/data', base()),
    );
    expect(buildCacheDir('/data', base({ mirror: 'https://deb.debian.org/debian' }))).not.toBe(
      buildCacheDir('/data', base()),
    );
  });

  it('ignores trailing slashes in the mirror', () => {
    expect(buildCacheDir('/data', base({ mirror: 'http://deb.debian.org/debian/' }))).toBe(
      buildCacheDir('/data', base()),
    );
  });

  it('does not take quadratic time on a mirror with a very long run of slashes', () => {
    const mirror = `http://${'/'.repeat(200_000)}a`;
    const started = performance.now();
    buildCacheDir('/data', base({ mirror }));
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('names the release and the architecture so the folder can be recognised', () => {
    expect(basename(buildCacheDir('/data', base({ release: 'forky' })))).toMatch(
      /^forky-amd64-[0-9a-f]{12}$/,
    );
  });

  it('stays one plain path segment whatever the mirror looks like', () => {
    const dir = buildCacheDir(
      '/data',
      base({ mirror: 'http://mirror.test/a/../../b c/?x=1:2&y=%2F' }),
    );
    expect(dirname(dir)).toBe(join('/data', 'cache'));
    expect(basename(dir)).toMatch(/^[a-z0-9-]+$/);
  });

  it('does not confuse a release that ends like an architecture with another combination', () => {
    const a = buildCacheDir('/data', base({ release: 'x-amd64', arch: 'amd64' }));
    const b = buildCacheDir('/data', base({ release: 'x', arch: 'amd64-amd64' }));
    expect(a).not.toBe(b);
  });
});
