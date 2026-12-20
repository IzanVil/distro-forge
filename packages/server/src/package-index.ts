import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { DEFAULT_MIRROR, DEFAULT_RELEASE } from '@distro-forge/core';
import { trimTrailingSlashes } from './trim-slashes.js';

export interface PackageInfo {
  name: string;
  description: string;
  sizeKb: number;
}

export interface PackageIndexOptions {
  cacheDir: string;
  mirror?: string;
  release?: string;
  component?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface Entry {
  info: PackageInfo;
  text: string;
}

interface Parsed {
  entries: Entry[];
  packages: Set<string>;
  providers: Map<string, Set<string>>;
  essential: Set<string>;
}

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RETRY_AFTER_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 120_000;
const DEFAULT_LIMIT = 50;

const gunzipAsync = promisify(gunzip);

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function detach(value: string): string {
  return Buffer.from(value, 'utf8').toString('utf8');
}

function* blocks(content: string): Generator<Map<string, string[]>> {
  let block = new Map<string, string[]>();
  let current: string[] | undefined;
  let start = 0;
  while (start <= content.length) {
    const newline = content.indexOf('\n', start);
    const end = newline === -1 ? content.length : newline;
    const line = content.endsWith('\r', end)
      ? content.slice(start, end - 1)
      : content.slice(start, end);
    start = end + 1;
    if (line.trim() === '') {
      if (block.size > 0) yield block;
      block = new Map();
      current = undefined;
    } else if (line.startsWith(' ') || line.startsWith('\t')) {
      current?.push(line.slice(1) === '.' ? '' : line.slice(1));
    } else {
      const colon = line.indexOf(':');
      if (colon === -1) continue;
      current = [line.slice(colon + 1).trim()];
      block.set(line.slice(0, colon).trim().toLowerCase(), current);
    }
  }
  if (block.size > 0) yield block;
}

function providedNames(info: Map<string, string[]>): string[] {
  return (info.get('provides') ?? [])
    .join(' ')
    .split(',')
    .map((provided) => {
      const value = provided.trim();
      const cut = [value.indexOf(' '), value.indexOf('(')].filter((index) => index !== -1);
      return cut.length === 0 ? value : value.slice(0, Math.min(...cut));
    })
    .filter((name) => name !== '');
}

function parsePackages(content: string): Parsed {
  const byName = new Map<string, Entry>();
  const packages = new Set<string>();
  const providers = new Map<string, Set<string>>();
  const essential = new Set<string>();
  for (const info of blocks(content)) {
    const raw = info.get('package')?.[0];
    if (raw === undefined || raw === '') continue;
    const name = detach(raw);
    packages.add(name);
    if (info.get('essential')?.[0] === 'yes' || info.get('protected')?.[0] === 'yes')
      essential.add(name);
    for (const virtual of providedNames(info)) {
      const set = providers.get(virtual);
      if (set === undefined) providers.set(detach(virtual), new Set([name]));
      else set.add(name);
    }
    if (byName.has(name)) continue;
    const description = detach((info.get('description') ?? []).join('\n').trimEnd());
    const sizeKb = Number.parseInt(info.get('installed-size')?.[0] ?? '', 10);
    byName.set(name, {
      info: { name, description, sizeKb: Number.isNaN(sizeKb) ? 0 : sizeKb },
      text: detach(`${name} ${description}`.toLowerCase()),
    });
  }
  const entries = [...byName.values()].sort((a, b) =>
    a.info.name < b.info.name ? -1 : a.info.name > b.info.name ? 1 : 0,
  );
  return { entries, packages, providers, essential };
}

export function searchIndexes(
  indexes: PackageIndex[],
  q: string,
  limit = DEFAULT_LIMIT,
): PackageInfo[] {
  const query = q.trim().toLowerCase();
  if (query === '' || limit <= 0) return [];
  const terms = query.split(/\s+/);
  const buckets: PackageInfo[][] = [[], [], [], []];
  for (const index of indexes)
    index.ranked(query, terms).forEach((found, rank) => {
      buckets[rank]?.push(...found);
    });
  const byName = (a: PackageInfo, b: PackageInfo): number =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  return buckets
    .flatMap((bucket) => (indexes.length > 1 ? bucket.sort(byName) : bucket))
    .slice(0, limit);
}

export class PackageIndex {
  readonly release: string;
  readonly component: string;
  private readonly cacheDir: string;
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private data: Parsed | undefined;
  private loadedAt = 0;
  private lastFailure: number | undefined;
  private pending: Promise<void> | undefined;

  constructor(opts: PackageIndexOptions) {
    this.release = opts.release ?? DEFAULT_RELEASE;
    this.component = opts.component ?? 'main';
    this.cacheDir = opts.cacheDir;
    const mirror = trimTrailingSlashes(opts.mirror ?? DEFAULT_MIRROR);
    this.url = `${mirror}/dists/${this.release}/${this.component}/binary-amd64/Packages.gz`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  refresh(): Promise<void> {
    this.pending ??= this.update().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  search(q: string, limit = DEFAULT_LIMIT): PackageInfo[] {
    return searchIndexes([this], q, limit);
  }

  ranked(query: string, terms: string[]): PackageInfo[][] {
    if (this.data === undefined) return [];
    const exact: PackageInfo[] = [];
    const prefix: PackageInfo[] = [];
    const inName: PackageInfo[] = [];
    const inDescription: PackageInfo[] = [];
    for (const { info, text } of this.data.entries) {
      if (info.name === query) exact.push(info);
      else if (info.name.startsWith(query)) prefix.push(info);
      else if (info.name.includes(query)) inName.push(info);
      else if (terms.every((term) => text.includes(term))) inDescription.push(info);
    }
    return [exact, prefix, inName, inDescription];
  }

  unknownPackages(names: string[]): string[] {
    const data = this.loaded();
    return names.filter((name) => !data.packages.has(name) && !data.providers.has(name));
  }

  providersOf(name: string): string[] | undefined {
    const data = this.loaded();
    const providers = data.packages.has(name) ? undefined : data.providers.get(name);
    return providers === undefined ? undefined : [...providers].sort();
  }

  isEssential(name: string): boolean {
    return this.loaded().essential.has(name);
  }

  private loaded(): Parsed {
    if (this.data === undefined)
      throw new Error('The package index is not loaded yet; call refresh() first');
    return this.data;
  }

  private get cacheFile(): string {
    const component = this.component === 'main' ? '' : `-${this.component}`;
    return join(this.cacheDir, `Packages-${this.release}${component}-amd64.gz`);
  }

  private fresh(time: number): boolean {
    return this.now() - time < MAX_AGE_MS;
  }

  private async cacheTime(): Promise<number | undefined> {
    try {
      return (await stat(this.cacheFile)).mtimeMs;
    } catch {
      return undefined;
    }
  }

  private async loadCache(mtime: number): Promise<void> {
    if (this.data !== undefined && this.loadedAt === mtime) return;
    const content = await gunzipAsync(await readFile(this.cacheFile));
    this.data = parsePackages(content.toString('utf8'));
    this.loadedAt = mtime;
  }

  private async usableCache(mtime: number): Promise<boolean> {
    try {
      await this.loadCache(mtime);
      return true;
    } catch {
      await rm(this.cacheFile, { force: true });
      return false;
    }
  }

  private async update(): Promise<void> {
    if (this.data !== undefined && this.fresh(this.loadedAt)) return;
    let cached = await this.cacheTime();
    if (cached !== undefined && this.fresh(cached)) {
      if (await this.usableCache(cached)) return;
      cached = undefined;
    }
    if (this.lastFailure !== undefined && this.now() - this.lastFailure < RETRY_AFTER_MS) {
      if (cached !== undefined && (await this.usableCache(cached))) return;
      if (this.data !== undefined) return;
    }
    try {
      await this.download();
      this.lastFailure = undefined;
    } catch (error) {
      this.lastFailure = this.now();
      if (cached !== undefined && (await this.usableCache(cached))) return;
      if (this.data !== undefined) return;
      throw new Error(`Could not download the package index from ${this.url}: ${message(error)}`);
    }
  }

  private async download(): Promise<void> {
    const response = await this.fetchImpl(this.url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    const compressed = Buffer.from(await response.arrayBuffer());
    const data = parsePackages((await gunzipAsync(compressed)).toString('utf8'));
    await mkdir(this.cacheDir, { recursive: true });
    const temporary = `${this.cacheFile}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, compressed);
      await rename(temporary, this.cacheFile);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
    this.data = data;
    this.loadedAt = (await this.cacheTime()) ?? this.now();
  }
}

export class PackageIndexes {
  private readonly opts: Omit<PackageIndexOptions, 'release' | 'component'>;
  private readonly byKey = new Map<string, PackageIndex>();

  constructor(opts: Omit<PackageIndexOptions, 'release' | 'component'>) {
    this.opts = opts;
  }

  forRelease(release: string, component = 'main'): PackageIndex {
    const key = `${release} ${component}`;
    let index = this.byKey.get(key);
    if (index === undefined) {
      index = new PackageIndex({ ...this.opts, release, component });
      this.byKey.set(key, index);
    }
    return index;
  }
}
