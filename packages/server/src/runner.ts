import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { BuildOptions, runBuild } from '@distro-forge/builder';
import { BOOT_MARKER, type generateTree } from '@distro-forge/core';
import type { BootTestOptions, BootTestResult, bootTest } from '@distro-forge/tester';
import { buildCacheDir } from './build-cache.js';
import { interruptedNote, type Job, type JobState, type JobStore } from './store.js';

export type JobEvent =
  | { type: 'state'; state: JobState }
  | { type: 'log'; line: string; seq: number }
  | { type: 'done'; isoPath: string }
  | { type: 'error'; phase: string; tail: string[]; reason?: 'interrupted' };

export interface JobRunnerDeps {
  store: JobStore;
  generate: typeof generateTree;
  build: typeof runBuild;
  test: typeof bootTest;
  dataDir: string;
  podmanBin?: string;
  image?: string;
  kvm?: boolean;
  qemuBin?: string;
  bootTimeoutMs?: number;
}

type Listener = (event: JobEvent) => void;

type Running = { id: string; controller: AbortController; cancelled: boolean; stopping: boolean };

const DEFAULT_BOOT_TIMEOUT_MS = 180_000;
const TAIL_LINES = 50;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isoFileName(job: Job): string {
  const slug = job.blueprint.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug === '' ? 'distro' : slug}-${job.blueprint.base.arch}.iso`;
}

function bootFailureTail(result: Exclude<BootTestResult, { ok: true }>): string[] {
  const lines = [result.serialLog, result.qemuOutput ?? '']
    .flatMap((text) => text.split(/\r?\n/))
    .filter((line) => line !== '');
  return lines.slice(-TAIL_LINES);
}

export class JobRunner {
  private readonly deps: JobRunnerDeps;
  private readonly queue: string[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly sequence = new Map<string, number>();
  private current: Running | undefined;
  private loop: Promise<void> | undefined;
  private stopped = false;

  constructor(deps: JobRunnerDeps) {
    this.deps = deps;
  }

  enqueue(id: string): void {
    if (this.stopped || this.queue.includes(id) || this.current?.id === id) return;
    this.queue.push(id);
    this.loop ??= this.drain();
  }

  cancel(id: string): void {
    if (this.current?.id === id) {
      this.current.cancelled = true;
      this.current.controller.abort();
      return;
    }
    const index = this.queue.indexOf(id);
    if (index === -1) return;
    this.queue.splice(index, 1);
    void this.cancelQueued(id);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.queue.splice(0);
    const running = this.current;
    if (running !== undefined) {
      running.cancelled = true;
      running.stopping = true;
      running.controller.abort();
    }
    await this.whenIdle();
  }

  subscribe(id: string, fn: Listener): () => void {
    const set = this.listeners.get(id) ?? new Set<Listener>();
    set.add(fn);
    this.listeners.set(id, set);
    return () => {
      set.delete(fn);
      if (set.size === 0) this.listeners.delete(id);
    };
  }

  whenIdle(): Promise<void> {
    return this.loop ?? Promise.resolve();
  }

  private async drain(): Promise<void> {
    try {
      for (let id = this.queue.shift(); id !== undefined; id = this.queue.shift()) {
        try {
          await this.run(id);
        } catch (error) {
          console.error(`Distro Forge could not run build ${id}: ${message(error)}`);
        }
      }
    } finally {
      this.loop = undefined;
    }
  }

  private emit(id: string, event: JobEvent): void {
    for (const fn of [...(this.listeners.get(id) ?? [])]) {
      try {
        fn(event);
      } catch {}
    }
  }

  private async log(id: string, line: string): Promise<void> {
    await this.deps.store.appendLog(id, line);
    const seq = (this.sequence.get(id) ?? 0) + 1;
    this.sequence.set(id, seq);
    this.emit(id, { type: 'log', line, seq });
  }

  private async setState(job: Job, state: JobState): Promise<void> {
    job.state = state;
    await this.deps.store.update(job);
    this.emit(job.id, { type: 'state', state });
  }

  private async fail(
    job: Job,
    phase: string,
    tail: string[],
    reason?: 'interrupted',
  ): Promise<void> {
    job.state = 'failed';
    job.error = reason === undefined ? { phase, tail } : { phase, tail, reason };
    await this.deps.store.update(job);
    this.emit(
      job.id,
      reason === undefined
        ? { type: 'error', phase, tail }
        : { type: 'error', phase, tail, reason },
    );
    this.emit(job.id, { type: 'state', state: 'failed' });
  }

  private async removeWork(id: string): Promise<void> {
    try {
      await this.deps.store.removeWorkDir(id);
    } catch (error) {
      await this.log(id, `distro-forge: could not remove the work directory: ${message(error)}`);
    }
  }

  private async removeOutput(id: string): Promise<void> {
    try {
      await rm(this.deps.store.paths(id).out, { recursive: true, force: true });
    } catch (error) {
      await this.log(id, `distro-forge: could not remove the output directory: ${message(error)}`);
    }
  }

  private async halt(job: Job, phase: JobState, running: Running): Promise<void> {
    if (!running.stopping) {
      await this.setState(job, 'cancelled');
      await this.removeWork(job.id);
      return this.removeOutput(job.id);
    }
    await this.log(job.id, interruptedNote(phase));
    await this.fail(
      job,
      phase,
      (await this.deps.store.readLog(job.id)).slice(-TAIL_LINES),
      'interrupted',
    );
  }

  private async cancelQueued(id: string): Promise<void> {
    const job = await this.deps.store.get(id);
    if (job?.state === 'queued') await this.setState(job, 'cancelled');
  }

  private buildOptions(job: Job, workDir: string, signal: AbortSignal): BuildOptions {
    const { podmanBin, image } = this.deps;
    return {
      workDir,
      cacheDir: buildCacheDir(this.deps.dataDir, job.blueprint.base),
      id: job.id,
      signal,
      ...(podmanBin === undefined ? {} : { podmanBin }),
      ...(image === undefined ? {} : { image }),
    };
  }

  private testOptions(isoPath: string, workDir: string, signal: AbortSignal): BootTestOptions {
    const { kvm, qemuBin } = this.deps;
    return {
      isoPath,
      marker: BOOT_MARKER,
      timeoutMs: this.deps.bootTimeoutMs ?? DEFAULT_BOOT_TIMEOUT_MS,
      workDir,
      signal,
      ...(kvm === undefined ? {} : { kvm }),
      ...(qemuBin === undefined ? {} : { qemuBin }),
    };
  }

  private async run(id: string): Promise<void> {
    const running: Running = {
      id,
      controller: new AbortController(),
      cancelled: false,
      stopping: false,
    };
    this.current = running;
    try {
      const job = await this.deps.store.get(id);
      if (job?.state !== 'queued' || this.stopped) return;
      if (running.cancelled) return await this.setState(job, 'cancelled');
      await this.execute(job, running);
    } finally {
      if (this.current === running) this.current = undefined;
    }
  }

  private async execute(job: Job, running: Running): Promise<void> {
    const { store } = this.deps;
    const { id } = job;
    this.sequence.set(id, (await store.readLog(id)).length);
    const paths = store.paths(id);
    let phase: JobState = 'generating';
    try {
      await this.setState(job, 'generating');
      const tree = this.deps.generate(job.blueprint);
      if (running.cancelled) return await this.halt(job, phase, running);

      phase = 'building';
      await this.setState(job, 'building');
      if (running.cancelled) return await this.halt(job, phase, running);
      await mkdir(paths.work, { recursive: true });
      let builtIso: string | undefined;
      for await (const event of this.deps.build(
        tree,
        this.buildOptions(job, paths.work, running.controller.signal),
      )) {
        if (event.type === 'log') await this.log(id, event.line);
        else if (event.type === 'phase') await this.log(id, `distro-forge: ${event.phase}`);
        else if (event.type === 'done') builtIso = event.isoPath;
        else if (event.type === 'failed') return await this.fail(job, 'building', event.tail);
        else return await this.halt(job, phase, running);
      }
      if (running.cancelled) return await this.halt(job, phase, running);
      if (builtIso === undefined)
        return await this.fail(job, 'building', ['E: the build finished without an ISO image']);

      await mkdir(paths.out, { recursive: true });
      const isoPath = join(paths.out, isoFileName(job));
      await rename(builtIso, isoPath);

      phase = 'testing';
      await this.setState(job, 'testing');
      if (running.cancelled) return await this.halt(job, phase, running);
      const result = await this.deps.test(
        this.testOptions(isoPath, join(paths.out, 'boot'), running.controller.signal),
      );
      if (running.cancelled) return await this.halt(job, phase, running);
      if (!result.ok) {
        const screenshot =
          result.screenshotPath === undefined ? '' : `; screenshot: ${result.screenshotPath}`;
        await this.log(id, `distro-forge: boot test failed (${result.reason})${screenshot}`);
        return await this.fail(job, 'testing', bootFailureTail(result));
      }

      job.isoPath = isoPath;
      job.state = 'done';
      await store.update(job);
      this.emit(id, { type: 'done', isoPath });
      this.emit(id, { type: 'state', state: 'done' });
      await this.removeWork(id);
    } catch (error) {
      const tail = [`E: ${message(error)}`];
      try {
        await this.fail(job, phase, tail);
      } catch (saveError) {
        this.emit(id, {
          type: 'error',
          phase,
          tail: [...tail, `E: the build state could not be saved: ${message(saveError)}`],
        });
        this.emit(id, { type: 'state', state: 'failed' });
      }
    } finally {
      if (job.state === 'failed') await this.removeWork(id);
      this.sequence.delete(id);
    }
  }
}
