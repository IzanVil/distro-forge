import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BuildEvent, BuildOptions } from '@distro-forge/builder';
import { type Blueprint, BOOT_MARKER, defaultBlueprint, generateTree } from '@distro-forge/core';
import type { BootTestOptions, BootTestResult } from '@distro-forge/tester';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCacheDir } from '../src/build-cache.js';
import { type JobEvent, JobRunner, type JobRunnerDeps } from '../src/runner.js';
import { type Job, type JobState, JobStore } from '../src/store.js';
import { FAKE_PODMAN, fakePodmanLog, tempDir } from './helpers.js';

type FakeBuild = (tree: Map<string, string>, opts: BuildOptions) => AsyncGenerator<BuildEvent>;

function successfulBuild(lines: string[] = ['lb bootstrap', 'lb chroot']): FakeBuild {
  return async function* (_tree, opts) {
    yield { type: 'phase', phase: 'preparing' };
    for (const line of lines) yield { type: 'log', line };
    const iso = join(opts.workDir, 'live-image-amd64.hybrid.iso');
    writeFileSync(iso, 'ISO');
    yield { type: 'done', isoPath: iso };
  };
}

function liveBuildLike(): FakeBuild {
  return async function* (tree, opts) {
    const release = /--distribution (\S+)/.exec(tree.get('auto/config') ?? '')?.[1] ?? 'unknown';
    const cached = join(opts.cacheDir, 'bootstrap');
    if (existsSync(cached)) {
      yield {
        type: 'log',
        line: `restored the bootstrap of ${readFileSync(cached, 'utf8')} for ${release}`,
      };
    } else {
      mkdirSync(opts.cacheDir, { recursive: true });
      writeFileSync(cached, release);
      yield { type: 'log', line: `bootstrapped ${release}` };
    }
    yield* successfulBuild([])(tree, opts);
  };
}

const passingTest = async (): Promise<BootTestResult> => ({ ok: true });

function setup(overrides: Partial<JobRunnerDeps> = {}) {
  fakePodmanLog();
  const dataDir = tempDir();
  const store = new JobStore(dataDir, { podmanBin: FAKE_PODMAN });
  const runner = new JobRunner({
    store,
    generate: generateTree,
    build: successfulBuild(),
    test: passingTest,
    dataDir,
    ...overrides,
  });
  return { dataDir, store, runner };
}

function record(runner: JobRunner, id: string): JobEvent[] {
  const events: JobEvent[] = [];
  runner.subscribe(id, (event) => events.push(event));
  return events;
}

function states(events: JobEvent[]): JobState[] {
  return events.flatMap((event) => (event.type === 'state' ? [event.state] : []));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('JobRunner', () => {
  it('runs generating, building, testing and done, keeping the ISO in out/ and removing work/', async () => {
    const { store, runner } = setup();
    const job = await store.create(defaultBlueprint());
    const events = record(runner, job.id);
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(states(events)).toEqual(['generating', 'building', 'testing', 'done']);
    const saved = await store.get(job.id);
    expect(saved?.state).toBe('done');
    expect(saved?.isoPath).toBe(join(store.paths(job.id).out, 'distro-forge-amd64.iso'));
    expect(readFileSync(saved?.isoPath ?? '', 'utf8')).toBe('ISO');
    expect(events).toContainEqual({ type: 'done', isoPath: saved?.isoPath });
    expect(existsSync(store.paths(job.id).work)).toBe(false);
  });

  it('gives the builder the job id, so the build container carries the same id as the build address', async () => {
    const ids: (string | undefined)[] = [];
    const build: FakeBuild = (tree, opts) => {
      ids.push(opts.id);
      return successfulBuild()(tree, opts);
    };
    const { store, runner } = setup({ build });
    const job = await store.create(defaultBlueprint());
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(ids).toEqual([job.id]);
  });

  it('passes the job directories, the cache of its release, marker and options to the builder and the boot test', async () => {
    let buildOptions: BuildOptions | undefined;
    let testOptions: BootTestOptions | undefined;
    const build: FakeBuild = (tree, opts) => {
      buildOptions = opts;
      return successfulBuild()(tree, opts);
    };
    const { dataDir, store, runner } = setup({
      build,
      test: async (opts) => {
        testOptions = opts;
        return { ok: true };
      },
      podmanBin: '/opt/podman',
      kvm: false,
      bootTimeoutMs: 1234,
    });
    const job = await store.create(defaultBlueprint());
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(buildOptions?.workDir).toBe(store.paths(job.id).work);
    expect(buildOptions?.cacheDir).toBe(buildCacheDir(dataDir, job.blueprint.base));
    expect(buildOptions?.podmanBin).toBe('/opt/podman');
    expect(buildOptions?.signal).toBeInstanceOf(AbortSignal);
    expect(testOptions).toEqual({
      isoPath: join(store.paths(job.id).out, 'distro-forge-amd64.iso'),
      marker: BOOT_MARKER,
      timeoutMs: 1234,
      workDir: join(store.paths(job.id).out, 'boot'),
      kvm: false,
      signal: expect.any(AbortSignal),
    });
  });

  it('gives each release its own build cache, so one never restores the bootstrap of another', async () => {
    const cacheDirs: string[] = [];
    const build: FakeBuild = (tree, opts) => {
      cacheDirs.push(opts.cacheDir);
      return liveBuildLike()(tree, opts);
    };
    const { dataDir, store, runner } = setup({ build });
    const run = async (change: (bp: Blueprint) => void): Promise<string[]> => {
      const bp = defaultBlueprint();
      change(bp);
      const job = await store.create(bp);
      runner.enqueue(job.id);
      await runner.whenIdle();
      expect((await store.get(job.id))?.state).toBe('done');
      return store.readLog(job.id);
    };
    const forky = await run((bp) => (bp.base.release = 'forky'));
    const trixie = await run((bp) => (bp.base.release = 'trixie'));
    const forkyAgain = await run((bp) => (bp.base.release = 'forky'));
    const otherMirror = await run((bp) => {
      bp.base.release = 'trixie';
      bp.base.mirror = 'http://ftp.es.debian.org/debian';
    });
    expect(forky).toContain('bootstrapped forky');
    expect(trixie).toContain('bootstrapped trixie');
    expect(forkyAgain).toContain('restored the bootstrap of forky for forky');
    expect(otherMirror).toContain('bootstrapped trixie');
    expect(cacheDirs[0]).not.toBe(cacheDirs[1]);
    expect(cacheDirs[2]).toBe(cacheDirs[0]);
    expect(new Set(cacheDirs).size).toBe(3);
    for (const dir of cacheDirs) expect(dirname(dir)).toBe(join(dataDir, 'cache'));
  });

  it('stores build output in the job log and streams it with increasing sequence numbers', async () => {
    const { store, runner } = setup({ build: successfulBuild(['first', 'second', 'third']) });
    const job = await store.create(defaultBlueprint());
    const events = record(runner, job.id);
    runner.enqueue(job.id);
    await runner.whenIdle();
    const logged = await store.readLog(job.id);
    expect(logged.filter((line) => ['first', 'second', 'third'].includes(line))).toEqual([
      'first',
      'second',
      'third',
    ]);
    const logEvents = events.flatMap((event) => (event.type === 'log' ? [event] : []));
    expect(logEvents.map((event) => event.line)).toEqual(logged);
    expect(logEvents.map((event) => event.seq)).toEqual(logged.map((_, index) => index + 1));
  });

  it('fails in building with the builder tail and removes the work directory, which can hold 10 GB', async () => {
    const tail = ['line 1', 'E: boom'];
    const { store, runner } = setup({
      build: async function* () {
        yield { type: 'log', line: 'line 1' };
        yield { type: 'failed', phase: 'packaging', tail };
      },
    });
    const job = await store.create(defaultBlueprint());
    const events = record(runner, job.id);
    runner.enqueue(job.id);
    await runner.whenIdle();
    const saved = await store.get(job.id);
    expect(saved?.state).toBe('failed');
    expect(saved?.error).toEqual({ phase: 'building', tail });
    expect(events).toContainEqual({ type: 'error', phase: 'building', tail });
    expect(states(events).at(-1)).toBe('failed');
    expect(existsSync(store.paths(job.id).work)).toBe(false);
  });

  it('fails in testing with the end of the serial log when the ISO does not boot', async () => {
    const serialLog = Array.from({ length: 80 }, (_, i) => `serial ${i + 1}`).join('\n');
    const { store, runner } = setup({
      test: async () => ({ ok: false, reason: 'timeout', serialLog, screenshotPath: '/tmp/s.png' }),
    });
    const job = await store.create(defaultBlueprint());
    runner.enqueue(job.id);
    await runner.whenIdle();
    const saved = await store.get(job.id);
    expect(saved?.state).toBe('failed');
    expect(saved?.error?.phase).toBe('testing');
    expect(saved?.error?.tail).toHaveLength(50);
    expect(saved?.error?.tail.at(-1)).toBe('serial 80');
    expect(existsSync(store.paths(job.id).work)).toBe(false);
  });

  it('includes QEMU output in the tail when QEMU itself fails', async () => {
    const { store, runner } = setup({
      test: async () => ({
        ok: false,
        reason: 'qemu-error',
        serialLog: '',
        qemuOutput: 'qemu: Could not open iso\n',
      }),
    });
    const job = await store.create(defaultBlueprint());
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect((await store.get(job.id))?.error?.tail).toContain('qemu: Could not open iso');
  });

  it('fails in generating when the tree cannot be generated', async () => {
    const { store, runner } = setup({
      generate: () => {
        throw new Error('bad tree');
      },
    });
    const job = await store.create(defaultBlueprint());
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect((await store.get(job.id))?.error).toEqual({
      phase: 'generating',
      tail: ['E: bad tree'],
    });
  });

  it('cancels a running build through its abort signal', async () => {
    let aborted = false;
    const { store, runner } = setup({
      build: async function* (_tree, opts) {
        yield { type: 'phase', phase: 'building' };
        if (opts.signal?.aborted !== true) {
          await new Promise((resolve) =>
            opts.signal?.addEventListener('abort', resolve, { once: true }),
          );
        }
        aborted = opts.signal?.aborted === true;
        yield { type: 'cancelled' };
      },
    });
    const job = await store.create(defaultBlueprint());
    const events: JobEvent[] = [];
    runner.subscribe(job.id, (event) => {
      events.push(event);
      if (event.type === 'log') runner.cancel(job.id);
    });
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(aborted).toBe(true);
    expect(states(events)).toEqual(['generating', 'building', 'cancelled']);
    expect((await store.get(job.id))?.state).toBe('cancelled');
  });

  it('removes the work directory of a cancelled build', async () => {
    const { store, runner } = setup({
      build: async function* (_tree, opts) {
        writeFileSync(join(opts.workDir, 'chroot.img'), 'big');
        yield { type: 'phase', phase: 'building' };
        if (opts.signal?.aborted !== true) {
          await new Promise((resolve) =>
            opts.signal?.addEventListener('abort', resolve, { once: true }),
          );
        }
        yield { type: 'cancelled' };
      },
    });
    const job = await store.create(defaultBlueprint());
    runner.subscribe(job.id, (event) => {
      if (event.type === 'log') runner.cancel(job.id);
    });
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect((await store.get(job.id))?.state).toBe('cancelled');
    expect(existsSync(store.paths(job.id).work)).toBe(false);
  });

  it('does not start the build when the job is cancelled before it begins', async () => {
    let started = false;
    const { store, runner } = setup({
      build: async function* (tree, opts) {
        started = true;
        yield* successfulBuild()(tree, opts);
      },
    });
    const job = await store.create(defaultBlueprint());
    const events: JobEvent[] = [];
    runner.subscribe(job.id, (event) => {
      events.push(event);
      if (event.type === 'state' && event.state === 'building') runner.cancel(job.id);
    });
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(started).toBe(false);
    expect(states(events)).toEqual(['generating', 'building', 'cancelled']);
    expect((await store.get(job.id))?.state).toBe('cancelled');
  });

  it('cancels a job whose cancel arrives while it is leaving the queue', async () => {
    let started = false;
    const { store, runner } = setup({
      build: async function* (tree, opts) {
        started = true;
        yield* successfulBuild()(tree, opts);
      },
    });
    const job = await store.create(defaultBlueprint());
    runner.enqueue(job.id);
    runner.cancel(job.id);
    await runner.whenIdle();
    expect(started).toBe(false);
    expect((await store.get(job.id))?.state).toBe('cancelled');
  });

  it('stops the boot test at once when the job is cancelled during it', async () => {
    let aborted = false;
    const { store, runner } = setup({
      test: (opts) =>
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve({ ok: true }), 2000);
          opts.signal?.addEventListener(
            'abort',
            () => {
              aborted = true;
              clearTimeout(timer);
              resolve({ ok: false, reason: 'cancelled', serialLog: '' });
            },
            { once: true },
          );
        }),
    });
    const job = await store.create(defaultBlueprint());
    const events: JobEvent[] = [];
    runner.subscribe(job.id, (event) => {
      events.push(event);
      if (event.type === 'state' && event.state === 'testing')
        setTimeout(() => runner.cancel(job.id), 5);
    });
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(aborted).toBe(true);
    expect(states(events)).toEqual(['generating', 'building', 'testing', 'cancelled']);
    expect((await store.get(job.id))?.state).toBe('cancelled');
  });

  it('marks a job cancelled during the boot test once the test returns', async () => {
    const { store, runner } = setup({
      test: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { ok: true };
      },
    });
    const job = await store.create(defaultBlueprint());
    const events: JobEvent[] = [];
    runner.subscribe(job.id, (event) => {
      events.push(event);
      if (event.type === 'state' && event.state === 'testing')
        setTimeout(() => runner.cancel(job.id), 5);
    });
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(states(events)).toEqual(['generating', 'building', 'testing', 'cancelled']);
    const saved = await store.get(job.id);
    expect(saved?.state).toBe('cancelled');
    expect(saved?.isoPath).toBeUndefined();
  });

  it('removes the ISO of a build cancelled during the boot test, since it can never be downloaded', async () => {
    const { store, runner } = setup({
      test: async (opts) => {
        mkdirSync(opts.workDir, { recursive: true });
        writeFileSync(join(opts.workDir, 'serial.log'), 'booting');
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { ok: true };
      },
    });
    const job = await store.create(defaultBlueprint());
    runner.subscribe(job.id, (event) => {
      if (event.type === 'state' && event.state === 'testing')
        setTimeout(() => runner.cancel(job.id), 5);
    });
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect((await store.get(job.id))?.state).toBe('cancelled');
    expect(existsSync(store.paths(job.id).out)).toBe(false);
  });

  it('cancels a queued job without ever building it', async () => {
    let release: () => void = () => {};
    const built: string[] = [];
    const build: FakeBuild = async function* (tree, opts) {
      built.push(opts.workDir);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      yield* successfulBuild()(tree, opts);
    };
    const { store, runner } = setup({ build });
    const first = await store.create(defaultBlueprint());
    const second = await store.create(defaultBlueprint());
    runner.enqueue(first.id);
    runner.enqueue(second.id);
    await vi.waitFor(() => expect(built).toHaveLength(1));
    runner.cancel(second.id);
    await vi.waitFor(async () => expect((await store.get(second.id))?.state).toBe('cancelled'));
    release();
    await runner.whenIdle();
    expect(built).toEqual([store.paths(first.id).work]);
    expect((await store.get(first.id))?.state).toBe('done');
  });

  it('runs jobs enqueued together one after another, never in parallel', async () => {
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];
    const build: FakeBuild = async function* (tree, opts) {
      active += 1;
      maxActive = Math.max(maxActive, active);
      order.push(opts.workDir);
      await new Promise((resolve) => setTimeout(resolve, 30));
      yield* successfulBuild()(tree, opts);
      active -= 1;
    };
    const { store, runner } = setup({ build });
    const jobs = [
      await store.create(defaultBlueprint()),
      await store.create(defaultBlueprint()),
      await store.create(defaultBlueprint()),
    ];
    for (const job of jobs) runner.enqueue(job.id);
    await runner.whenIdle();
    expect(maxActive).toBe(1);
    expect(order).toEqual(jobs.map((job) => store.paths(job.id).work));
    for (const job of jobs) expect((await store.get(job.id))?.state).toBe('done');
  });

  it('lets a late subscriber read the full history from the store', async () => {
    const { store, runner } = setup({ build: successfulBuild(['a', 'b']) });
    const job = await store.create(defaultBlueprint());
    runner.enqueue(job.id);
    await runner.whenIdle();
    const late = record(runner, job.id);
    expect(late).toEqual([]);
    expect(await store.readLog(job.id)).toEqual(expect.arrayContaining(['a', 'b']));
  });

  it('reports a build whose state cannot be saved and goes on with the next one', async () => {
    fakePodmanLog();
    const dataDir = tempDir();
    const full = new Set<string>();
    const noSpace = () => new Error('ENOSPC: no space left on device, write');
    const store = new (class extends JobStore {
      override async appendLog(id: string, line: string): Promise<void> {
        if (full.has(id)) throw noSpace();
        return super.appendLog(id, line);
      }
      override async update(job: Job): Promise<void> {
        if (full.has(job.id) && job.state === 'failed') throw noSpace();
        return super.update(job);
      }
    })(dataDir, { podmanBin: FAKE_PODMAN });
    const runner = new JobRunner({
      store,
      generate: generateTree,
      build: successfulBuild(),
      test: passingTest,
      dataDir,
    });
    const first = await store.create(defaultBlueprint());
    const second = await store.create(defaultBlueprint());
    full.add(first.id);
    const events = record(runner, first.id);
    const next = record(runner, second.id);
    runner.enqueue(first.id);
    runner.enqueue(second.id);
    await runner.whenIdle();
    const error = events.find((event) => event.type === 'error');
    expect(error).toMatchObject({ type: 'error', phase: 'building' });
    expect(error?.type === 'error' ? error.tail.join('\n') : '').toContain('ENOSPC');
    expect(states(events).at(-1)).toBe('failed');
    expect(states(next).at(-1)).toBe('done');
  });

  it('goes on with the next build when one cannot even be read', async () => {
    fakePodmanLog();
    const dataDir = tempDir();
    let broken = '';
    const store = new (class extends JobStore {
      override async get(id: string): Promise<Job | undefined> {
        if (id === broken) throw new Error('EIO: i/o error, read');
        return super.get(id);
      }
    })(dataDir, { podmanBin: FAKE_PODMAN });
    const runner = new JobRunner({
      store,
      generate: generateTree,
      build: successfulBuild(),
      test: passingTest,
      dataDir,
    });
    const first = await store.create(defaultBlueprint());
    const second = await store.create(defaultBlueprint());
    broken = first.id;
    const next = record(runner, second.id);
    runner.enqueue(first.id);
    runner.enqueue(second.id);
    await runner.whenIdle();
    expect(states(next).at(-1)).toBe('done');
  });

  it('keeps running when a subscriber throws', async () => {
    const { store, runner } = setup();
    const job = await store.create(defaultBlueprint());
    runner.subscribe(job.id, () => {
      throw new Error('listener broke');
    });
    const events = record(runner, job.id);
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(states(events).at(-1)).toBe('done');
  });

  it('stops delivering events after unsubscribe', async () => {
    const { store, runner } = setup();
    const job = await store.create(defaultBlueprint());
    const events: JobEvent[] = [];
    const unsubscribe = runner.subscribe(job.id, (event) => {
      events.push(event);
      if (event.type === 'state' && event.state === 'generating') unsubscribe();
    });
    runner.enqueue(job.id);
    await runner.whenIdle();
    expect(events).toEqual([{ type: 'state', state: 'generating' }]);
  });
});

describe('JobRunner.stop', () => {
  function abortableBuild() {
    let calls = 0;
    let aborted = false;
    const build: FakeBuild = async function* (_tree, opts) {
      calls += 1;
      yield { type: 'log', line: 'lb bootstrap' };
      if (opts.signal?.aborted !== true) {
        await new Promise((resolve) =>
          opts.signal?.addEventListener('abort', resolve, { once: true }),
        );
      }
      aborted = true;
      yield { type: 'cancelled' };
    };
    return { build, aborted: () => aborted, calls: () => calls };
  }

  it('stops the running build and marks it interrupted because the server stopped', async () => {
    const fake = abortableBuild();
    const { store, runner } = setup({ build: fake.build });
    const job = await store.create(defaultBlueprint());
    const events: JobEvent[] = [];
    let stopped: Promise<void> | undefined;
    runner.subscribe(job.id, (event) => {
      events.push(event);
      if (event.type === 'log' && event.line === 'lb bootstrap') stopped = runner.stop();
    });
    runner.enqueue(job.id);
    await vi.waitFor(() => expect(stopped).toBeDefined());
    await stopped;
    expect(fake.aborted()).toBe(true);
    const saved = await store.get(job.id);
    expect(saved?.state).toBe('failed');
    expect(saved?.error).toMatchObject({ phase: 'building', reason: 'interrupted' });
    expect(saved?.error?.tail.at(-1)).toBe(
      'distro-forge: interrupted while building because the server stopped',
    );
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'error', phase: 'building', reason: 'interrupted' }),
    );
    expect(states(events).at(-1)).toBe('failed');
    expect(existsSync(store.paths(job.id).work)).toBe(false);
  });

  it('stops a boot test in progress and marks the job interrupted in testing', async () => {
    let stopped: Promise<void> | undefined;
    const { store, runner } = setup({
      test: (opts) =>
        new Promise((resolve) => {
          opts.signal?.addEventListener(
            'abort',
            () => resolve({ ok: false, reason: 'cancelled', serialLog: '' }),
            { once: true },
          );
        }),
    });
    const job = await store.create(defaultBlueprint());
    runner.subscribe(job.id, (event) => {
      if (event.type === 'state' && event.state === 'testing') stopped = runner.stop();
    });
    runner.enqueue(job.id);
    await vi.waitFor(() => expect(stopped).toBeDefined());
    await stopped;
    const saved = await store.get(job.id);
    expect(saved?.state).toBe('failed');
    expect(saved?.error).toMatchObject({ phase: 'testing', reason: 'interrupted' });
    expect(saved?.isoPath).toBeUndefined();
  });

  it('leaves queued jobs queued for the next start and builds nothing more', async () => {
    const fake = abortableBuild();
    const { store, runner } = setup({ build: fake.build });
    const first = await store.create(defaultBlueprint());
    const second = await store.create(defaultBlueprint());
    let stopped: Promise<void> | undefined;
    runner.subscribe(first.id, (event) => {
      if (event.type === 'log' && event.line === 'lb bootstrap') stopped = runner.stop();
    });
    runner.enqueue(first.id);
    runner.enqueue(second.id);
    await vi.waitFor(() => expect(stopped).toBeDefined());
    await stopped;
    runner.enqueue(second.id);
    await runner.whenIdle();
    expect(fake.calls()).toBe(1);
    expect((await store.get(second.id))?.state).toBe('queued');
  });

  it('does not start a job that was about to start when the runner stops', async () => {
    const fake = abortableBuild();
    const { store, runner } = setup({ build: fake.build });
    const job = await store.create(defaultBlueprint());
    runner.enqueue(job.id);
    await runner.stop();
    await runner.whenIdle();
    expect(fake.calls()).toBe(0);
    expect((await store.get(job.id))?.state).toBe('queued');
  });
});
