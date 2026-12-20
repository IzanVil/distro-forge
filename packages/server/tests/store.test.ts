import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultBlueprint } from '@distro-forge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Job, JobStore } from '../src/store.js';
import { FAKE_PODMAN, fakePodmanLog, tempDir } from './helpers.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

const OTHER_CONTAINER = 'distro-forge-build-0d8f5c1e-6a2b-4c3d-9e8f-7a6b5c4d3e2f';

describe('JobStore', () => {
  it('persists jobs across instances', async () => {
    const dataDir = tempDir();
    const created = await new JobStore(dataDir).create(defaultBlueprint());
    const reopened = new JobStore(dataDir);
    expect(created.state).toBe('queued');
    expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(Number.isNaN(Date.parse(created.createdAt))).toBe(false);
    expect(await reopened.get(created.id)).toEqual(created);
    expect(existsSync(join(dataDir, 'jobs', created.id, 'job.json'))).toBe(true);
  });

  it('lists every job, newest first', async () => {
    const store = new JobStore(tempDir());
    const first = await store.create(defaultBlueprint());
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await store.create(defaultBlueprint());
    expect((await store.list()).map((job) => job.id)).toEqual([second.id, first.id]);
  });

  it('lists jobs created in the same millisecond newest first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
    try {
      const store = new JobStore(tempDir());
      const created: Job[] = [];
      for (let index = 0; index < 20; index++) {
        created.push(await store.create(defaultBlueprint()));
      }
      expect((await store.list()).map((job) => job.id)).toEqual(
        created.map((job) => job.id).reverse(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('saves updates', async () => {
    const dataDir = tempDir();
    const store = new JobStore(dataDir);
    const job = await store.create(defaultBlueprint());
    await store.update({ ...job, state: 'done', isoPath: '/x/forge.iso' });
    expect(await new JobStore(dataDir).get(job.id)).toMatchObject({
      state: 'done',
      isoPath: '/x/forge.iso',
    });
  });

  it('returns undefined for unknown or malformed ids without touching paths outside the store', async () => {
    const dataDir = tempDir();
    writeFileSync(join(dataDir, 'job.json'), JSON.stringify({ id: 'leak' }));
    const store = new JobStore(join(dataDir, 'inner'));
    expect(await store.get('6f1c1b8e-1111-4222-8333-944444444444')).toBeUndefined();
    expect(await store.get('../..')).toBeUndefined();
    expect(await store.get('..')).toBeUndefined();
    await expect(store.appendLog('../escape', 'x')).rejects.toThrow(/invalid job id/i);
  });

  it('keeps log lines in order', async () => {
    const store = new JobStore(tempDir());
    const job = await store.create(defaultBlueprint());
    for (const line of ['one', 'two', 'three']) await store.appendLog(job.id, line);
    expect(await store.readLog(job.id)).toEqual(['one', 'two', 'three']);
    expect(await store.readLog((await store.create(defaultBlueprint())).id)).toEqual([]);
  });

  it('marks jobs that were running when the server stopped as failed with reason interrupted', async () => {
    fakePodmanLog();
    const dataDir = tempDir();
    const store = new JobStore(dataDir, { podmanBin: FAKE_PODMAN });
    const jobs: Record<string, Job> = {};
    for (const state of [
      'queued',
      'generating',
      'building',
      'testing',
      'done',
      'failed',
      'cancelled',
    ] as const) {
      const job = await store.create(defaultBlueprint());
      await store.appendLog(job.id, `last line of ${state}`);
      jobs[state] = { ...job, state };
      await store.update(jobs[state]);
    }
    await new JobStore(dataDir, { podmanBin: FAKE_PODMAN }).recoverInterrupted();
    for (const state of ['generating', 'building', 'testing'] as const) {
      const recovered = await store.get(jobs[state]?.id ?? '');
      expect(recovered?.state).toBe('failed');
      expect(recovered?.error?.phase).toBe(state);
      expect(recovered?.error?.reason).toBe('interrupted');
      expect(recovered?.error?.tail).toContain(`last line of ${state}`);
    }
    for (const state of ['queued', 'done', 'failed', 'cancelled'] as const) {
      expect(await store.get(jobs[state]?.id ?? '')).toEqual(jobs[state]);
    }
  });

  it('removes the work directory of the jobs it marks interrupted, and only theirs', async () => {
    fakePodmanLog();
    const store = new JobStore(tempDir(), { podmanBin: FAKE_PODMAN });
    const interrupted = await store.create(defaultBlueprint());
    await store.update({ ...interrupted, state: 'building' });
    const done = await store.create(defaultBlueprint());
    await store.update({ ...done, state: 'done' });
    for (const job of [interrupted, done]) {
      mkdirSync(join(store.paths(job.id).work, 'chroot'), { recursive: true });
      writeFileSync(join(store.paths(job.id).work, 'chroot', 'big'), 'x');
    }
    await store.recoverInterrupted();
    expect(existsSync(store.paths(interrupted.id).work)).toBe(false);
    expect(existsSync(store.paths(done.id).work)).toBe(true);
    expect((await store.get(interrupted.id))?.state).toBe('failed');
  });

  it('stops only the build containers of its own interrupted jobs when recovering', async () => {
    const log = fakePodmanLog();
    const store = new JobStore(tempDir(), { podmanBin: FAKE_PODMAN });
    const building = await store.create(defaultBlueprint());
    await store.update({ ...building, state: 'building' });
    const testing = await store.create(defaultBlueprint());
    await store.update({ ...testing, state: 'testing' });
    vi.stubEnv('FAKE_PODMAN_PS', `${OTHER_CONTAINER}\ndistro-forge-build-${building.id}\n`);
    await store.recoverInterrupted();
    expect(readFileSync(log, 'utf8')).toBe(
      'ps --all --filter name=^distro-forge-build- --format {{.Names}}\n' +
        `rm --force --time 0 distro-forge-build-${building.id}\n`,
    );
    expect((await store.get(building.id))?.error?.tail.at(-1)).toBe(
      `distro-forge: stopped the leftover build container distro-forge-build-${building.id}`,
    );
    expect((await store.get(testing.id))?.error?.tail.at(-1)).toBe(
      'distro-forge: interrupted while testing because the server stopped',
    );
  });

  it('leaves the build containers of other Distro Forge instances running', async () => {
    const log = fakePodmanLog();
    vi.stubEnv('FAKE_PODMAN_PS', `${OTHER_CONTAINER}\n`);
    const store = new JobStore(tempDir(), { podmanBin: FAKE_PODMAN });
    const job = await store.create(defaultBlueprint());
    await store.update({ ...job, state: 'building' });
    await store.recoverInterrupted();
    expect(readFileSync(log, 'utf8')).toBe(
      'ps --all --filter name=^distro-forge-build- --format {{.Names}}\n',
    );
    const recovered = await store.get(job.id);
    expect(recovered?.error?.reason).toBe('interrupted');
    expect(recovered?.error?.tail.at(-1)).toBe(
      'distro-forge: interrupted while building because the server stopped',
    );
  });

  it('does not touch podman when no job was interrupted', async () => {
    const log = fakePodmanLog();
    const store = new JobStore(tempDir(), { podmanBin: FAKE_PODMAN });
    const job = await store.create(defaultBlueprint());
    await store.update({ ...job, state: 'done' });
    await store.recoverInterrupted();
    expect(existsSync(log)).toBe(false);
  });

  it('still marks jobs interrupted when podman cannot be asked, and says so in the log', async () => {
    fakePodmanLog();
    vi.stubEnv('FAKE_PODMAN_FAIL', '1');
    const store = new JobStore(tempDir(), { podmanBin: FAKE_PODMAN });
    const job = await store.create(defaultBlueprint());
    await store.update({ ...job, state: 'testing' });
    await store.recoverInterrupted();
    const recovered = await store.get(job.id);
    expect(recovered?.state).toBe('failed');
    expect(recovered?.error?.reason).toBe('interrupted');
    expect(recovered?.error?.tail.at(-1)).toMatch(
      /could not look for a leftover build container: Error: fake podman failure/,
    );
  });

  it('removes a work directory through podman unshare', async () => {
    const log = fakePodmanLog();
    const store = new JobStore(tempDir(), { podmanBin: FAKE_PODMAN });
    const job = await store.create(defaultBlueprint());
    const work = store.paths(job.id).work;
    mkdirSync(join(work, 'chroot', 'etc'), { recursive: true });
    writeFileSync(join(work, 'chroot', 'etc', 'shadow'), 'x');
    await store.removeWorkDir(job.id);
    expect(readFileSync(log, 'utf8')).toBe(`unshare rm -rf ${work}\n`);
    expect(existsSync(work)).toBe(false);
    expect(existsSync(store.paths(job.id).dir)).toBe(true);
  });

  it('skips podman when the work directory does not exist', async () => {
    const log = fakePodmanLog();
    const store = new JobStore(tempDir(), { podmanBin: FAKE_PODMAN });
    const job = await store.create(defaultBlueprint());
    await store.removeWorkDir(job.id);
    expect(existsSync(log)).toBe(false);
  });

  it('reports podman failures when removing a work directory', async () => {
    fakePodmanLog();
    vi.stubEnv('FAKE_PODMAN_FAIL', '1');
    const store = new JobStore(tempDir(), { podmanBin: FAKE_PODMAN });
    const job = await store.create(defaultBlueprint());
    mkdirSync(store.paths(job.id).work, { recursive: true });
    await expect(store.removeWorkDir(job.id)).rejects.toThrow(/fake podman failure/);
  });
});
