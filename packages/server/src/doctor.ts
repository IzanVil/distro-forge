import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execa } from 'execa';
import { resolveDataDir } from './data-dir.js';

export interface DoctorCheck {
  id: 'podman' | 'podman-rootless' | 'qemu' | 'kvm' | 'disk' | 'shellcheck';
  ok: boolean;
  hint?: string;
}

export type DoctorRun = (cmd: string, args: string[]) => Promise<{ code: number; out: string }>;

export interface DoctorOptions {
  dataDir?: string;
  minFreeBytes?: number;
}

const GB = 1024 ** 3;
const DEFAULT_MIN_FREE_BYTES = 20 * GB;
const COMMAND_TIMEOUT_MS = 30_000;
const MIN_QEMU: [number, number] = [9, 1];

type Family = 'fedora' | 'debian';

const INSTALL = {
  fedora: { podman: 'sudo dnf install podman', qemu: 'sudo dnf install qemu-system-x86', shellcheck: 'sudo dnf install ShellCheck' },
  debian: { podman: 'sudo apt install podman', qemu: 'sudo apt install qemu-system-x86', shellcheck: 'sudo apt install shellcheck' },
} as const;

function hints(family: Family, ubuntu: boolean) {
  const install = INSTALL[family];
  const qemuRelease = ubuntu ? ' Ubuntu 24.04 only offers QEMU 8.2; Ubuntu 26.04 offers a recent enough one.' : '';
  return {
    podman: `Install Podman: ${install.podman}`,
    'podman-rootless':
      'Run Distro Forge as your normal user, not as root, and give that user subordinate IDs: sudo usermod --add-subuids 100000-165535 --add-subgids 100000-165535 $USER && podman system migrate',
    qemu: `Install QEMU 9.1 or newer, which the boot test needs: ${install.qemu}.${qemuRelease}`,
    kvm: 'Distro Forge needs KVM to boot-test each ISO in time. Enable virtualization (VT-x or AMD-V) in the firmware settings and allow your user to use /dev/kvm: sudo usermod -aG kvm $USER, then log out and back in.',
    shellcheck: `Install ShellCheck: ${install.shellcheck}`,
  };
}

function osIds(osRelease: string): string[] {
  const ids: string[] = [];
  for (const line of osRelease.split('\n')) {
    const match = /^(ID|ID_LIKE)=(.*)$/.exec(line.trim());
    if (match !== null) ids.push(...(match[2] ?? '').replace(/^["']|["']$/g, '').split(/\s+/));
  }
  return ids.filter((id) => id !== '');
}

const defaultRun: DoctorRun = async (cmd, args) => {
  const result = await execa(cmd, args, { reject: false, stdin: 'ignore', all: true, timeout: COMMAND_TIMEOUT_MS });
  return { code: result.exitCode ?? 127, out: result.all ?? '' };
};

function existingAncestor(path: string): string {
  let current = resolve(path);
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current);
  return current;
}

function check(id: DoctorCheck['id'], ok: boolean, hint: string): DoctorCheck {
  return ok ? { id, ok } : { id, ok, hint };
}

async function succeeds(run: DoctorRun, cmd: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  try {
    const { code, out } = await run(cmd, args);
    return { ok: code === 0, out };
  } catch {
    return { ok: false, out: '' };
  }
}

function recentQemu(out: string): boolean {
  const match = /QEMU emulator version (\d+)\.(\d+)/.exec(out);
  if (match === null) return false;
  const [major, minor] = [Number(match[1]), Number(match[2])];
  return major > MIN_QEMU[0] || (major === MIN_QEMU[0] && minor >= MIN_QEMU[1]);
}

async function freeBytes(run: DoctorRun, dir: string): Promise<number | undefined> {
  const { ok, out } = await succeeds(run, 'df', ['--output=avail', '-B1', dir]);
  if (!ok) return undefined;
  const last = out.trim().split('\n').at(-1)?.trim() ?? '';
  return /^\d+$/.test(last) ? Number(last) : undefined;
}

export async function runDoctor(run: DoctorRun = defaultRun, opts: DoctorOptions = {}): Promise<DoctorCheck[]> {
  const dataDir = opts.dataDir ?? resolveDataDir();
  const minFree = opts.minFreeBytes ?? DEFAULT_MIN_FREE_BYTES;
  const diskDir = existingAncestor(dataDir);
  const [os, podman, rootless, qemu, kvm, free, shellcheck] = await Promise.all([
    succeeds(run, 'cat', ['/etc/os-release']),
    succeeds(run, 'podman', ['--version']),
    succeeds(run, 'podman', ['info', '--format', '{{.Host.Security.Rootless}}']),
    succeeds(run, 'qemu-system-x86_64', ['--version']),
    succeeds(run, 'sh', ['-c', 'test -r /dev/kvm && test -w /dev/kvm']),
    freeBytes(run, diskDir),
    succeeds(run, 'shellcheck', ['--version']),
  ]);
  const needed = `${Math.round(minFree / GB)} GB`;
  const ids = os.ok ? osIds(os.out) : [];
  const ubuntu = ids.includes('ubuntu');
  const hint = hints(ubuntu || ids.includes('debian') ? 'debian' : 'fedora', ubuntu);
  return [
    check('podman', podman.ok, hint.podman),
    check('podman-rootless', rootless.ok && rootless.out.trim() === 'true', hint['podman-rootless']),
    check('qemu', qemu.ok && recentQemu(qemu.out), hint.qemu),
    check('kvm', kvm.ok, hint.kvm),
    check(
      'disk',
      free !== undefined && free >= minFree,
      `Free up space for ${dataDir}: at least ${needed} are needed for builds. Each finished build keeps its ISO: delete the builds you no longer need from the list of builds. podman system prune removes unused containers and images.`,
    ),
    check('shellcheck', shellcheck.ok, hint.shellcheck),
  ];
}
