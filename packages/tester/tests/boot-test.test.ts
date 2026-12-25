import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type BootTestOptions, bootTest } from '../src/index.js';

const MARKER = 'DISTRO-FORGE-BOOT-OK';

function fixture(name: string): string {
  return fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
}

function options(qemu: string, extra: Partial<BootTestOptions> = {}): BootTestOptions {
  const workDir = mkdtempSync(join(tmpdir(), 'distro-forge-tester-'));
  return {
    isoPath: '/images/live.iso',
    marker: MARKER,
    timeoutMs: 5000,
    qemuBin: fixture(qemu),
    workDir,
    ...extra,
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function qemuPid(workDir: string): number {
  return Number(readFileSync(join(workDir, 'qemu.pid'), 'utf8'));
}

function qemuArgs(workDir: string): string[] {
  return JSON.parse(readFileSync(join(workDir, 'args.json'), 'utf8')) as string[];
}

describe('bootTest', () => {
  it('passes as soon as the marker appears on the serial console, even split across writes', async () => {
    const opts = options('fake-qemu-ok.mjs');
    const started = Date.now();
    const result = await bootTest(opts);
    expect(result).toEqual({ ok: true });
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('does not count the time the computer slept, which only the wall clock sees', async () => {
    const now = Date.now;
    const jump = setTimeout(() => {
      Date.now = () => now() + 60 * 60 * 1000;
    }, 100);
    try {
      expect(await bootTest(options('fake-qemu-ok.mjs'))).toEqual({ ok: true });
    } finally {
      clearTimeout(jump);
      Date.now = now;
    }
  });

  it('always stops QEMU after a successful boot', async () => {
    const opts = options('fake-qemu-ok.mjs');
    await bootTest(opts);
    expect(isAlive(qemuPid(opts.workDir))).toBe(false);
  });

  it('stops QEMU at once and reports the boot test as cancelled when its signal is aborted', async () => {
    const controller = new AbortController();
    const opts = options('fake-qemu-silent.mjs', { timeoutMs: 60_000, signal: controller.signal });
    const started = Date.now();
    setTimeout(() => controller.abort(), 800);
    const result = await bootTest(opts);
    expect(result).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(Date.now() - started).toBeLessThan(4000);
    expect(isAlive(qemuPid(opts.workDir))).toBe(false);
  });

  it('does not start QEMU when its signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const opts = options('fake-qemu-ok.mjs', { signal: controller.signal });
    expect(await bootTest(opts)).toEqual({ ok: false, reason: 'cancelled', serialLog: '' });
    expect(existsSync(join(opts.workDir, 'qemu.pid'))).toBe(false);
  });

  it('times out when the marker never appears, keeping the serial log and a screenshot', async () => {
    const opts = options('fake-qemu-silent.mjs', { timeoutMs: 1200 });
    const result = await bootTest(opts);
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    if (result.ok) return;
    expect(result.serialLog).toContain('stuck waiting for root device');
    expect(result.screenshotPath).toBe(join(opts.workDir, 'screenshot.png'));
    expect(statSync(result.screenshotPath ?? '').size).toBeGreaterThan(0);
    expect(isAlive(qemuPid(opts.workDir))).toBe(false);
  });

  it('reports qemu-error with QEMU output when QEMU exits on its own', async () => {
    const opts = options('fake-qemu-crash.mjs');
    const started = Date.now();
    const result = await bootTest(opts);
    expect(result).toMatchObject({ ok: false, reason: 'qemu-error' });
    if (result.ok) return;
    expect(result.qemuOutput).toContain("Could not open '/nope.iso'");
    expect(result.screenshotPath).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('ignores a marker left in serial.log by a previous run', async () => {
    const opts = options('fake-qemu-silent.mjs', { timeoutMs: 800 });
    writeFileSync(join(opts.workDir, 'serial.log'), `${MARKER}\n`);
    const result = await bootTest(opts);
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
  });

  it('boots headless from the ISO with 2 GB of memory, the serial console in workDir and a QMP socket', async () => {
    const opts = options('fake-qemu-ok.mjs', { kvm: false });
    await bootTest(opts);
    const args = qemuArgs(opts.workDir);
    expect(args).toEqual(expect.arrayContaining(['-display', 'none']));
    expect(args).toEqual(
      expect.arrayContaining(['-serial', `file:${join(opts.workDir, 'serial.log')}`]),
    );
    expect(args).toEqual(expect.arrayContaining(['-m', '2048']));
    expect(args).toEqual(expect.arrayContaining(['-cdrom', '/images/live.iso']));
    expect(args).toContain('-no-reboot');
    expect(args[args.indexOf('-qmp') + 1]).toMatch(/^unix:.+,server,nowait$/);
    expect(args).not.toContain('-enable-kvm');
  });

  it('tells QEMU to exit with its parent, so a killed server leaves no virtual machine behind', async () => {
    const opts = options('fake-qemu-ok.mjs', { kvm: false });
    await bootTest(opts);
    const args = qemuArgs(opts.workDir);
    expect(args[args.indexOf('-run-with') + 1]).toBe('exit-with-parent=on');
  });

  it('enables KVM when requested', async () => {
    const opts = options('fake-qemu-ok.mjs', { kvm: true });
    await bootTest(opts);
    expect(qemuArgs(opts.workDir)).toContain('-enable-kvm');
  });

  it('removes its QMP socket afterwards', async () => {
    const opts = options('fake-qemu-silent.mjs', { timeoutMs: 600 });
    await bootTest(opts);
    const socket =
      (qemuArgs(opts.workDir)[qemuArgs(opts.workDir).indexOf('-qmp') + 1] ?? '')
        .replace(/^unix:/, '')
        .split(',')[0] ?? '';
    expect(socket).not.toBe('');
    expect(existsSync(socket)).toBe(false);
  });
});
