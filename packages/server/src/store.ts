import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CONTAINER_PREFIX } from '@distro-forge/builder';
import type { Blueprint } from '@distro-forge/core';
import { execa } from 'execa';

export type JobState =
  'queued' | 'generating' | 'building' | 'testing' | 'done' | 'failed' | 'cancelled';

export interface JobError {
  phase: string;
  tail: string[];
  reason?: 'interrupted';
}

export interface Job {
  id: string;
  blueprint: Blueprint;
  state: JobState;
  createdAt: string;
  isoPath?: string;
  error?: JobError;
}

export interface JobPaths {
  dir: string;
  json: string;
  log: string;
  work: string;
  out: string;
}

export interface JobStoreOptions {
  podmanBin?: string;
}

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RUNNING_STATES: readonly JobState[] = ['generating', 'building', 'testing'];
const TAIL_LINES = 50;

export function isJobId(id: string): boolean {
  return ID_PATTERN.test(id);
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export function interruptedNote(state: string): string {
  return `distro-forge: interrupted while ${state} because the server stopped`;
}

export class JobStore {
  readonly dataDir: string;
  private readonly podmanBin: string;
  private lastCreatedAt = 0;

  constructor(dataDir: string, opts: JobStoreOptions = {}) {
    this.dataDir = dataDir;
    this.podmanBin = opts.podmanBin ?? 'podman';
  }

  paths(id: string): JobPaths {
    if (!isJobId(id)) throw new Error(`Invalid job id: ${id}`);
    const dir = join(this.dataDir, 'jobs', id);
    return {
      dir,
      json: join(dir, 'job.json'),
      log: join(dir, 'log.txt'),
      work: join(dir, 'work'),
      out: join(dir, 'out'),
    };
  }

  async create(blueprint: Blueprint): Promise<Job> {
    this.lastCreatedAt = Math.max(Date.now(), this.lastCreatedAt + 1);
    const job: Job = {
      id: randomUUID(),
      blueprint,
      state: 'queued',
      createdAt: new Date(this.lastCreatedAt).toISOString(),
    };
    const paths = this.paths(job.id);
    await mkdir(paths.dir, { recursive: true });
    await writeFile(paths.log, '');
    await this.update(job);
    return job;
  }

  async get(id: string): Promise<Job | undefined> {
    if (!isJobId(id)) return undefined;
    try {
      return JSON.parse(await readFile(this.paths(id).json, 'utf8')) as Job;
    } catch {
      return undefined;
    }
  }

  async update(job: Job): Promise<void> {
    const { json } = this.paths(job.id);
    const temporary = `${json}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(job, null, 2)}\n`);
    await rename(temporary, json);
  }

  async list(): Promise<Job[]> {
    let entries: string[];
    try {
      entries = await readdir(join(this.dataDir, 'jobs'));
    } catch {
      return [];
    }
    const jobs = await Promise.all(entries.filter(isJobId).map((id) => this.get(id)));
    return jobs
      .filter((job): job is Job => job !== undefined)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  async appendLog(id: string, line: string): Promise<void> {
    await appendFile(this.paths(id).log, `${line.replaceAll('\n', ' ')}\n`);
  }

  async readLog(id: string): Promise<string[]> {
    try {
      const content = await readFile(this.paths(id).log, 'utf8');
      return content === '' ? [] : content.replace(/\n$/, '').split('\n');
    } catch {
      return [];
    }
  }

  async recoverInterrupted(): Promise<void> {
    const interrupted = (await this.list()).filter((job) => RUNNING_STATES.includes(job.state));
    if (interrupted.length === 0) return;
    const cleanup = await this.stopLeftoverContainers(interrupted);
    for (const job of interrupted) {
      await this.appendLog(job.id, interruptedNote(job.state));
      const note = cleanup.get(job.id);
      if (note !== undefined) await this.appendLog(job.id, note);
      const tail = (await this.readLog(job.id)).slice(-TAIL_LINES);
      await this.update({
        ...job,
        state: 'failed',
        error: { phase: job.state, tail, reason: 'interrupted' },
      });
      try {
        await this.removeWorkDir(job.id);
      } catch (error) {
        await this.appendLog(
          job.id,
          `distro-forge: could not remove the work directory: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async stopLeftoverContainers(jobs: Job[]): Promise<Map<string, string>> {
    const notes = new Map<string, string>();
    const listed = await execa(
      this.podmanBin,
      ['ps', '--all', '--filter', `name=^${CONTAINER_PREFIX}`, '--format', '{{.Names}}'],
      { reject: false, stdin: 'ignore' },
    );
    if (listed.exitCode !== 0) {
      const note = `distro-forge: could not look for a leftover build container: ${listed.stderr || listed.shortMessage}`;
      for (const job of jobs) notes.set(job.id, note);
      return notes;
    }
    const existing = new Set(listed.stdout.split('\n').map((name) => name.trim()));
    const leftovers = jobs
      .map((job) => ({ id: job.id, name: `${CONTAINER_PREFIX}${job.id}` }))
      .filter(({ name }) => existing.has(name));
    if (leftovers.length === 0) return notes;
    const names = leftovers.map(({ name }) => name);
    const removed = await execa(this.podmanBin, ['rm', '--force', '--time', '0', ...names], {
      reject: false,
      stdin: 'ignore',
    });
    for (const { id, name } of leftovers) {
      notes.set(
        id,
        removed.exitCode === 0
          ? `distro-forge: stopped the leftover build container ${name}`
          : `distro-forge: could not stop the leftover build container ${name}: ${removed.stderr || removed.shortMessage}`,
      );
    }
    return notes;
  }

  async remove(id: string): Promise<void> {
    const { dir } = this.paths(id);
    const result = await execa(this.podmanBin, ['unshare', 'rm', '-rf', dir], {
      reject: false,
      stdin: 'ignore',
    });
    if (result.exitCode !== 0) {
      throw new Error(`Could not remove ${dir}: ${result.stderr || result.shortMessage}`);
    }
  }

  async removeWorkDir(id: string): Promise<void> {
    const { work } = this.paths(id);
    if (!(await exists(work))) return;
    const result = await execa(this.podmanBin, ['unshare', 'rm', '-rf', work], {
      reject: false,
      stdin: 'ignore',
    });
    if (result.exitCode !== 0) {
      throw new Error(`Could not remove ${work}: ${result.stderr || result.shortMessage}`);
    }
  }
}
