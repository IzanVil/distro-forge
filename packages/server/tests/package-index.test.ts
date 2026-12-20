import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { DEFAULT_MIRROR } from '@distro-forge/core';
import { describe, expect, it } from 'vitest';
import { PackageIndex, PackageIndexes, type PackageIndexOptions } from '../src/package-index.js';
import { tempDir } from './helpers.js';

const FIXTURE = readFileSync(new URL('./fixtures/Packages.gz', import.meta.url));
const MIRROR = 'http://mirror.test/debian';
const INDEX_URL = `${MIRROR}/dists/trixie/main/binary-amd64/Packages.gz`;
const DAY_MS = 24 * 60 * 60 * 1000;

type Reply = Buffer | Error | number;

function fakeFetch(...replies: Reply[]) {
  const calls: { url: string; signal: AbortSignal | undefined }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), signal: init?.signal ?? undefined });
    const reply = replies.length > 1 ? replies.shift() : replies[0];
    if (reply instanceof Error) throw reply;
    if (typeof reply === 'number') return new Response('nope', { status: reply });
    return new Response(new Uint8Array(reply ?? FIXTURE));
  }) as typeof fetch;
  return { impl, calls };
}

function makeIndex(
  cacheDir: string,
  fetchImpl: typeof fetch,
  extra: Partial<PackageIndexOptions> = {},
): PackageIndex {
  return new PackageIndex({ cacheDir, mirror: MIRROR, release: 'trixie', fetchImpl, ...extra });
}

async function loaded(fetchImpl = fakeFetch(FIXTURE).impl): Promise<PackageIndex> {
  const index = makeIndex(tempDir(), fetchImpl);
  await index.refresh();
  return index;
}

function cacheFiles(cacheDir: string): string[] {
  return existsSync(cacheDir) ? readdirSync(cacheDir) : [];
}

function age(cacheDir: string, ms: number): void {
  const [file] = cacheFiles(cacheDir);
  const when = new Date(Date.now() - ms);
  utimesSync(join(cacheDir, file ?? ''), when, when);
}

const networkDown = (): Error => new TypeError('fetch failed');

describe('PackageIndex parsing', () => {
  it('reads multi-line descriptions and Installed-Size', async () => {
    const index = await loaded();
    expect(index.search('hello')[0]).toEqual({
      name: 'hello',
      description: [
        'example package based on GNU hello',
        'The GNU hello program produces a familiar, friendly greeting.  It',
        'allows non-programmers to use a classic computer science tool which',
        'would otherwise be unavailable to them.',
        '',
        'Seriously, though: this is an example of how to do a Debian package.',
      ].join('\n'),
      sizeKb: 280,
    });
  });

  it('does not mix other multi-line fields into the description', async () => {
    const index = await loaded();
    expect(index.search('vim')[0]).toEqual({
      name: 'vim',
      description: 'Vi IMproved - enhanced vi editor',
      sizeKb: 3930,
    });
    expect(index.search('role::program')).toEqual([]);
  });

  it('uses 0 as the size of a package without Installed-Size', async () => {
    const index = await loaded();
    expect(index.search('meta-empty')[0]?.sizeKb).toBe(0);
  });

  it('accepts CRLF line endings', async () => {
    const text =
      'Package: crlf-pkg\r\nInstalled-Size: 12\r\nDescription: windows endings\r\n\r\nPackage: other\r\nDescription: second\r\n';
    const index = await loaded(fakeFetch(gzipSync(text)).impl);
    expect(index.search('crlf-pkg')).toEqual([
      { name: 'crlf-pkg', description: 'windows endings', sizeKb: 12 },
    ]);
    expect(index.unknownPackages(['crlf-pkg', 'other'])).toEqual([]);
  });
});

describe('PackageIndex mirror', () => {
  it('does not take quadratic time on a mirror with a very long run of slashes', () => {
    const mirror = `http://${'/'.repeat(200_000)}a`;
    const started = performance.now();
    makeIndex('/cache', fakeFetch(FIXTURE).impl, { mirror });
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('ignores trailing slashes in the mirror', async () => {
    const fetched = fakeFetch(FIXTURE);
    await makeIndex(tempDir(), fetched.impl, { mirror: `${MIRROR}///` }).refresh();
    expect(fetched.calls.map((call) => call.url)).toEqual([INDEX_URL]);
  });
});

describe('PackageIndex.search', () => {
  it('ranks the exact name, then name prefixes, then other name matches, then description matches', async () => {
    const index = await loaded();
    expect(index.search('vim').map((pkg) => pkg.name)).toEqual([
      'vim',
      'vim-common',
      'vim-tiny',
      'neovim',
      'kakoune',
    ]);
  });

  it('ignores case and surrounding spaces', async () => {
    const index = await loaded();
    expect(index.search('  VIM ').map((pkg) => pkg.name)).toEqual(
      index.search('vim').map((pkg) => pkg.name),
    );
  });

  it('matches every word of a multi-word query against the name and the description', async () => {
    const index = await loaded();
    expect(index.search('text editor').map((pkg) => pkg.name)).toEqual(['nano']);
    expect(index.search('greeting').map((pkg) => pkg.name)).toEqual(['hello']);
  });

  it('returns nothing for an empty query', async () => {
    const index = await loaded();
    expect(index.search('')).toEqual([]);
    expect(index.search('   ')).toEqual([]);
  });

  it('returns at most limit results, 50 by default', async () => {
    const text = Array.from(
      { length: 60 },
      (_, i) => `Package: pkg-${String(i).padStart(2, '0')}\nDescription: number ${i}\n`,
    ).join('\n');
    const index = await loaded(fakeFetch(gzipSync(text)).impl);
    expect(index.search('pkg')).toHaveLength(50);
    expect(index.search('pkg', 3).map((pkg) => pkg.name)).toEqual(['pkg-00', 'pkg-01', 'pkg-02']);
  });
});

describe('PackageIndex.unknownPackages', () => {
  it('returns the names that do not exist', async () => {
    const index = await loaded();
    expect(index.unknownPackages(['vim', 'vimm'])).toEqual(['vimm']);
  });

  it('keeps the order of the names it is given', async () => {
    const index = await loaded();
    expect(index.unknownPackages(['zzz', 'nano', 'aaa', 'hello', 'mmm'])).toEqual([
      'zzz',
      'aaa',
      'mmm',
    ]);
  });

  it('treats names provided by another package as known', async () => {
    const index = await loaded();
    expect(
      index.unknownPackages(['editor', 'mail-transport-agent', 'default-mta', 'libfoo-abi']),
    ).toEqual([]);
  });

  it('lists the packages behind a name that only exists as a Provides', async () => {
    const index = await loaded();
    expect(index.providersOf('editor')).toEqual(['nano', 'neovim', 'vim', 'vim-tiny']);
    expect(index.providersOf('libfoo-abi')).toEqual(['libfoo2']);
    expect(index.providersOf('vim')).toBeUndefined();
    expect(index.providersOf('vimm')).toBeUndefined();
  });

  it('treats a name that is a real package as a package even when others provide it', async () => {
    const content =
      'Package: mawk\nProvides: awk\n\nPackage: awk\n\nPackage: gawk\nProvides: awk\n';
    const index = await loaded(fakeFetch(gzipSync(content)).impl);
    expect(index.providersOf('awk')).toBeUndefined();
  });

  it('knows the packages apt will not remove because Debian needs them', async () => {
    const content =
      'Package: bash\nEssential: yes\n\nPackage: login\nProtected: yes\n\nPackage: vim\nEssential: no\n';
    const index = await loaded(fakeFetch(gzipSync(content)).impl);
    expect(['bash', 'login', 'vim', 'vimm'].map((name) => index.isEssential(name))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('refuses to answer before the index has been loaded', () => {
    const index = makeIndex(tempDir(), fakeFetch(FIXTURE).impl);
    expect(() => index.unknownPackages(['vim'])).toThrow(/not loaded/i);
  });

  it('exposes the release it indexes', () => {
    expect(makeIndex(tempDir(), fakeFetch(FIXTURE).impl).release).toBe('trixie');
  });
});

describe('PackageIndex.refresh', () => {
  it('downloads dists/<release>/main/binary-amd64/Packages.gz from the mirror and caches it on disk', async () => {
    const cacheDir = tempDir();
    const fetch = fakeFetch(FIXTURE);
    await makeIndex(cacheDir, fetch.impl, { mirror: `${MIRROR}/` }).refresh();
    expect(fetch.calls.map((call) => call.url)).toEqual([INDEX_URL]);
    expect(fetch.calls[0]?.signal).toBeInstanceOf(AbortSignal);
    const files = cacheFiles(cacheDir);
    expect(files).toHaveLength(1);
    expect(readFileSync(join(cacheDir, files[0] ?? ''))).toEqual(FIXTURE);
  });

  it('does not download again while the loaded index is fresh', async () => {
    const fetch = fakeFetch(FIXTURE);
    const index = makeIndex(tempDir(), fetch.impl);
    await index.refresh();
    await index.refresh();
    expect(fetch.calls).toHaveLength(1);
  });

  it('shares one download between concurrent refresh calls', async () => {
    const fetch = fakeFetch(FIXTURE);
    const index = makeIndex(tempDir(), fetch.impl);
    await Promise.all([index.refresh(), index.refresh(), index.refresh()]);
    expect(fetch.calls).toHaveLength(1);
  });

  it('uses a cache younger than 24 hours without downloading', async () => {
    const cacheDir = tempDir();
    await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
    age(cacheDir, DAY_MS - 60_000);
    const fetch = fakeFetch(networkDown());
    const index = makeIndex(cacheDir, fetch.impl);
    await index.refresh();
    expect(fetch.calls).toHaveLength(0);
    expect(index.unknownPackages(['vim', 'vimm'])).toEqual(['vimm']);
  });

  it('downloads again when the cache is older than 24 hours', async () => {
    const cacheDir = tempDir();
    await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
    age(cacheDir, DAY_MS + 60_000);
    const fetch = fakeFetch(gzipSync('Package: brand-new\nDescription: only in the new index\n'));
    const index = makeIndex(cacheDir, fetch.impl);
    await index.refresh();
    expect(fetch.calls).toHaveLength(1);
    expect(index.unknownPackages(['brand-new', 'vim'])).toEqual(['vim']);
    const [file] = cacheFiles(cacheDir);
    expect(Date.now() - statSync(join(cacheDir, file ?? '')).mtimeMs).toBeLessThan(60_000);
  });

  it('downloads again when an index loaded in memory becomes older than 24 hours', async () => {
    let now = Date.now();
    const fetch = fakeFetch(FIXTURE);
    const index = makeIndex(tempDir(), fetch.impl, { now: () => now });
    await index.refresh();
    now += DAY_MS + 60_000;
    await index.refresh();
    expect(fetch.calls).toHaveLength(2);
  });

  it('keeps using an old cache without failing when the network is down', async () => {
    const cacheDir = tempDir();
    await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
    age(cacheDir, 3 * DAY_MS);
    const fetch = fakeFetch(networkDown());
    const index = makeIndex(cacheDir, fetch.impl);
    await expect(index.refresh()).resolves.toBeUndefined();
    expect(fetch.calls).toHaveLength(1);
    expect(index.unknownPackages(['vim', 'vimm'])).toEqual(['vimm']);
  });

  it('treats an HTTP error as a failed download', async () => {
    const cacheDir = tempDir();
    await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
    age(cacheDir, 3 * DAY_MS);
    const index = makeIndex(cacheDir, fakeFetch(404).impl);
    await index.refresh();
    expect(index.unknownPackages(['vim'])).toEqual([]);
    await expect(makeIndex(tempDir(), fakeFetch(404).impl).refresh()).rejects.toThrow(/404/);
  });

  it('never replaces a good cache with a corrupt download', async () => {
    const cacheDir = tempDir();
    await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
    age(cacheDir, 3 * DAY_MS);
    const index = makeIndex(cacheDir, fakeFetch(Buffer.from('this is not gzip')).impl);
    await index.refresh();
    expect(index.unknownPackages(['vim'])).toEqual([]);
    const files = cacheFiles(cacheDir);
    expect(files).toHaveLength(1);
    expect(readFileSync(join(cacheDir, files[0] ?? ''))).toEqual(FIXTURE);
  });

  it('downloads again when a recent cache file cannot be read', async () => {
    const cacheDir = tempDir();
    await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
    const [file] = cacheFiles(cacheDir);
    writeFileSync(join(cacheDir, file ?? ''), '');
    const fetch = fakeFetch(FIXTURE);
    const index = makeIndex(cacheDir, fetch.impl);
    await index.refresh();
    expect(fetch.calls).toHaveLength(1);
    expect(index.unknownPackages(['vim', 'vimm'])).toEqual(['vimm']);
    expect(readFileSync(join(cacheDir, file ?? ''))).toEqual(FIXTURE);
  });

  it('fails, naming the URL, when the cache file cannot be read and there is no network', async () => {
    for (const ageMs of [0, 3 * DAY_MS]) {
      const cacheDir = tempDir();
      await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
      const [file] = cacheFiles(cacheDir);
      writeFileSync(join(cacheDir, file ?? ''), FIXTURE.subarray(0, 100));
      age(cacheDir, ageMs);
      await expect(makeIndex(cacheDir, fakeFetch(networkDown()).impl).refresh()).rejects.toThrow(
        INDEX_URL,
      );
    }
  });

  it('fails, naming the URL, when there is neither a cache nor a network', async () => {
    const cacheDir = tempDir();
    const index = makeIndex(cacheDir, fakeFetch(networkDown()).impl);
    await expect(index.refresh()).rejects.toThrow(INDEX_URL);
    expect(cacheFiles(cacheDir)).toEqual([]);
  });

  it('waits a few minutes before trying the network again after a failure', async () => {
    const cacheDir = tempDir();
    await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
    age(cacheDir, 3 * DAY_MS);
    let now = Date.now();
    const fetch = fakeFetch(networkDown(), networkDown(), FIXTURE);
    const index = makeIndex(cacheDir, fetch.impl, { now: () => now });
    await index.refresh();
    await index.refresh();
    expect(fetch.calls).toHaveLength(1);
    now += 6 * 60_000;
    await index.refresh();
    expect(fetch.calls).toHaveLength(2);
  });

  it('keeps indexes for different releases apart', async () => {
    const cacheDir = tempDir();
    await makeIndex(cacheDir, fakeFetch(FIXTURE).impl).refresh();
    const fetch = fakeFetch(gzipSync('Package: only-in-sid\nDescription: x\n'));
    const sid = makeIndex(cacheDir, fetch.impl, { release: 'sid' });
    await sid.refresh();
    expect(fetch.calls.map((call) => call.url)).toEqual([
      `${MIRROR}/dists/sid/main/binary-amd64/Packages.gz`,
    ]);
    expect(sid.unknownPackages(['only-in-sid', 'vim'])).toEqual(['vim']);
    expect(cacheFiles(cacheDir)).toHaveLength(2);
  });
});

describe('PackageIndexes', () => {
  it('keeps one index per release, reused on every call, each with its own cache file', async () => {
    const cacheDir = tempDir();
    const fetched = fakeFetch(FIXTURE);
    const indexes = new PackageIndexes({ cacheDir, mirror: MIRROR, fetchImpl: fetched.impl });
    const forky = indexes.forRelease('forky');
    expect(indexes.forRelease('forky')).toBe(forky);
    expect(forky.release).toBe('forky');
    const trixie = indexes.forRelease('trixie');
    expect(trixie).not.toBe(forky);
    expect(trixie.release).toBe('trixie');
    await forky.refresh();
    await trixie.refresh();
    expect(fetched.calls.map((call) => call.url)).toEqual([
      `${MIRROR}/dists/forky/main/binary-amd64/Packages.gz`,
      INDEX_URL,
    ]);
    expect(cacheFiles(cacheDir).sort()).toEqual([
      'Packages-forky-amd64.gz',
      'Packages-trixie-amd64.gz',
    ]);
  });

  it('keeps the non-free-firmware index of a release apart from its main index', async () => {
    const cacheDir = tempDir();
    const fetched = fakeFetch(
      gzipSync(
        'Package: firmware-iwlwifi\nDescription: Binary firmware for Intel Wireless cards\n',
      ),
    );
    const indexes = new PackageIndexes({ cacheDir, mirror: MIRROR, fetchImpl: fetched.impl });
    const firmware = indexes.forRelease('trixie', 'non-free-firmware');
    expect(indexes.forRelease('trixie', 'non-free-firmware')).toBe(firmware);
    expect(indexes.forRelease('trixie')).not.toBe(firmware);
    await firmware.refresh();
    expect(fetched.calls.map((call) => call.url)).toEqual([
      `${MIRROR}/dists/trixie/non-free-firmware/binary-amd64/Packages.gz`,
    ]);
    expect(cacheFiles(cacheDir)).toEqual(['Packages-trixie-non-free-firmware-amd64.gz']);
    expect(firmware.unknownPackages(['firmware-iwlwifi', 'vim'])).toEqual(['vim']);
  });

  it('downloads from the official Debian mirror unless told otherwise', async () => {
    const fetched = fakeFetch(FIXTURE);
    await new PackageIndexes({ cacheDir: tempDir(), fetchImpl: fetched.impl })
      .forRelease('bookworm')
      .refresh();
    expect(fetched.calls.map((call) => call.url)).toEqual([
      `${DEFAULT_MIRROR}/dists/bookworm/main/binary-amd64/Packages.gz`,
    ]);
  });
});
