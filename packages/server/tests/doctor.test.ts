import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveDataDir } from '../src/data-dir.js';
import { type DoctorCheck, type DoctorRun, runDoctor } from '../src/doctor.js';
import { tempDir } from './helpers.js';

type Reply = { code: number; out: string } | Error;

const GB = 1024 ** 3;

function healthy(dataDir: string): Record<string, Reply> {
  return {
    'podman --version': { code: 0, out: 'podman version 5.8.9\n' },
    'podman info --format {{.Host.Security.Rootless}}': { code: 0, out: 'true\n' },
    'qemu-system-x86_64 --version': { code: 0, out: 'QEMU emulator version 10.2.2\n' },
    'sh -c test -r /dev/kvm && test -w /dev/kvm': { code: 0, out: '' },
    [`df --output=avail -B1 ${dataDir}`]: {
      code: 0,
      out: `       Avail\n${String(50 * GB)}\n`,
    },
    'shellcheck --version': {
      code: 0,
      out: 'ShellCheck - shell script analysis tool\nversion: 0.11.0\n',
    },
  };
}

function fakeRun(replies: Record<string, Reply>) {
  const calls: string[] = [];
  const run: DoctorRun = async (cmd, args) => {
    const key = [cmd, ...args].join(' ');
    calls.push(key);
    const reply = replies[key] ?? { code: 127, out: `${cmd}: command not found` };
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { run, calls };
}

function byId(checks: DoctorCheck[]): Record<string, DoctorCheck> {
  return Object.fromEntries(checks.map((check) => [check.id, check]));
}

describe('runDoctor', () => {
  it('reports every check as ok on a healthy machine, in a fixed order and without hints', async () => {
    const dataDir = tempDir();
    const checks = await runDoctor(fakeRun(healthy(dataDir)).run, { dataDir });
    expect(checks).toEqual([
      { id: 'podman', ok: true },
      { id: 'podman-rootless', ok: true },
      { id: 'qemu', ok: true },
      { id: 'kvm', ok: true },
      { id: 'disk', ok: true },
      { id: 'shellcheck', ok: true },
    ]);
  });

  const failures: [DoctorCheck['id'], (dataDir: string) => [string, Reply], RegExp][] = [
    [
      'podman',
      () => ['podman --version', { code: 127, out: 'podman: command not found' }],
      /sudo dnf install podman/,
    ],
    [
      'podman-rootless',
      () => ['podman info --format {{.Host.Security.Rootless}}', { code: 0, out: 'false\n' }],
      /usermod --add-subuids 100000-165535 --add-subgids 100000-165535/,
    ],
    [
      'qemu',
      () => ['qemu-system-x86_64 --version', { code: 127, out: '' }],
      /sudo dnf install qemu-system-x86/,
    ],
    [
      'kvm',
      () => ['sh -c test -r /dev/kvm && test -w /dev/kvm', { code: 1, out: '' }],
      /sudo usermod -aG kvm/,
    ],
    [
      'disk',
      (dataDir) => [`df --output=avail -B1 ${dataDir}`, { code: 0, out: `Avail\n${String(GB)}\n` }],
      /20 GB/,
    ],
    [
      'shellcheck',
      () => ['shellcheck --version', { code: 127, out: '' }],
      /sudo dnf install ShellCheck/,
    ],
  ];

  it.each(failures)(
    'fails only %s, with a Fedora hint, when that requirement is missing',
    async (id, failure, hint) => {
      const dataDir = tempDir();
      const [key, reply] = failure(dataDir);
      const checks = byId(
        await runDoctor(fakeRun({ ...healthy(dataDir), [key]: reply }).run, { dataDir }),
      );
      expect(checks[id]?.ok).toBe(false);
      expect(checks[id]?.hint).toMatch(hint);
      for (const other of Object.values(checks)) {
        if (other.id !== id) expect(other).toEqual({ id: other.id, ok: true });
      }
    },
  );

  const missing = (dataDir: string, osRelease: Reply): Record<string, Reply> => ({
    ...healthy(dataDir),
    'cat /etc/os-release': osRelease,
    'podman --version': { code: 127, out: '' },
    'qemu-system-x86_64 --version': {
      code: 0,
      out: 'QEMU emulator version 8.2.2 (Debian 1:8.2.2+ds-0ubuntu1.4)\n',
    },
    'shellcheck --version': { code: 127, out: '' },
  });

  it.each([
    [
      'Ubuntu',
      'PRETTY_NAME="Ubuntu 24.04.5 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\nID_LIKE=debian\n',
    ],
    ['Debian', 'PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\nNAME="Debian GNU/Linux"\nID=debian\n'],
    [
      'a distribution based on Ubuntu',
      'NAME="Linux Mint"\nID=linuxmint\nID_LIKE="ubuntu debian"\n',
    ],
  ])('gives apt commands instead of dnf ones on %s', async (_name, osRelease) => {
    const dataDir = tempDir();
    const checks = byId(
      await runDoctor(fakeRun(missing(dataDir, { code: 0, out: osRelease })).run, { dataDir }),
    );
    expect(checks.podman?.hint).toMatch(/sudo apt install podman/);
    expect(checks.qemu?.hint).toMatch(/QEMU 9\.1 or newer.*sudo apt install qemu-system-x86/);
    expect(checks.shellcheck?.hint).toMatch(/sudo apt install shellcheck/);
    for (const check of Object.values(checks)) expect(check.hint ?? '').not.toMatch(/dnf/);
  });

  it.each([
    [
      'Ubuntu',
      'ID=ubuntu\nID_LIKE=debian\n',
      ['sudo apt install podman'],
      ['sudo apt install qemu-system-x86'],
      ['sudo apt install shellcheck'],
    ],
    [
      'Fedora',
      'ID=fedora\n',
      ['sudo dnf install podman'],
      ['sudo dnf install qemu-system-x86'],
      ['sudo dnf install ShellCheck'],
    ],
  ])(
    'lists the commands to copy on %s, apart from the hint',
    async (_name, osRelease, podman, qemu, shellcheck) => {
      const dataDir = tempDir();
      const checks = byId(
        await runDoctor(fakeRun(missing(dataDir, { code: 0, out: osRelease })).run, { dataDir }),
      );
      expect(checks.podman?.commands).toEqual(podman);
      expect(checks.qemu?.commands).toEqual(qemu);
      expect(checks.shellcheck?.commands).toEqual(shellcheck);
    },
  );

  it.each(failures)('gives %s commands that its hint names', async (id, failure) => {
    const dataDir = tempDir();
    const [key, reply] = failure(dataDir);
    const check = byId(
      await runDoctor(fakeRun({ ...healthy(dataDir), [key]: reply }).run, { dataDir }),
    )[id];
    expect(check?.commands?.length).toBeGreaterThan(0);
    for (const command of check?.commands ?? []) expect(check?.hint).toContain(command);
  });

  it('tells Ubuntu users that 24.04 only offers QEMU 8.2 and 26.04 a recent enough one', async () => {
    const dataDir = tempDir();
    const ubuntu = {
      code: 0,
      out: 'NAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\nID_LIKE=debian\n',
    };
    const checks = byId(await runDoctor(fakeRun(missing(dataDir, ubuntu)).run, { dataDir }));
    expect(checks.qemu?.hint).toMatch(/Ubuntu 24\.04 only offers QEMU 8\.2.*Ubuntu 26\.04/);
  });

  it.each([
    ['Fedora', { code: 0, out: 'NAME="Fedora Linux"\nVERSION_ID=45\nID=fedora\n' }],
    [
      'a machine whose /etc/os-release cannot be read',
      { code: 1, out: 'cat: /etc/os-release: No such file or directory' },
    ],
  ] as [string, Reply][])('keeps the dnf commands on %s', async (_name, osRelease) => {
    const dataDir = tempDir();
    const checks = byId(await runDoctor(fakeRun(missing(dataDir, osRelease)).run, { dataDir }));
    expect(checks.podman?.hint).toMatch(/sudo dnf install podman/);
    expect(checks.qemu?.hint).toMatch(/sudo dnf install qemu-system-x86/);
    expect(checks.qemu?.hint).not.toMatch(/Ubuntu/);
    expect(checks.shellcheck?.hint).toMatch(/sudo dnf install ShellCheck/);
  });

  it('says that builds need KVM, since without it the boot test cannot finish in time', async () => {
    const dataDir = tempDir();
    const reply = { 'sh -c test -r /dev/kvm && test -w /dev/kvm': { code: 1, out: '' } };
    const checks = byId(
      await runDoctor(fakeRun({ ...healthy(dataDir), ...reply }).run, { dataDir }),
    );
    expect(checks.kvm?.hint).toContain('Distro Forge needs KVM');
    expect(checks.kvm?.hint).not.toMatch(/without KVM the boot test still runs/i);
  });

  it('asks for QEMU 9.1 or newer, which the boot test needs to stop QEMU with the server', async () => {
    const dataDir = tempDir();
    const qemu = async (out: string) =>
      byId(
        await runDoctor(
          fakeRun({ ...healthy(dataDir), 'qemu-system-x86_64 --version': { code: 0, out } }).run,
          { dataDir },
        ),
      ).qemu;
    for (const old of [
      'QEMU emulator version 7.2.22 (Debian 1:7.2+dfsg-7+deb12u18+b3)\n',
      'QEMU emulator version 8.2.2 (Debian 1:8.2.2+ds-0ubuntu1.4)\n',
      'QEMU emulator version 9.0.0\n',
      'qemu-system-x86_64: unexpected output\n',
    ]) {
      const check = await qemu(old);
      expect(check?.ok).toBe(false);
      expect(check?.hint).toMatch(/QEMU 9\.1 or newer/);
    }
    for (const recent of [
      'QEMU emulator version 9.1.0\n',
      'QEMU emulator version 11.1.3 (qemu-11.1.3-1.fc45)\nCopyright (c) 2003-2025 Fabrice Bellard\n',
    ]) {
      expect(await qemu(recent)).toEqual({ id: 'qemu', ok: true });
    }
  });

  it('treats a command that throws as a failed check without failing the whole doctor', async () => {
    const dataDir = tempDir();
    const checks = byId(
      await runDoctor(
        fakeRun({ ...healthy(dataDir), 'qemu-system-x86_64 --version': new Error('spawn failed') })
          .run,
        { dataDir },
      ),
    );
    expect(checks.qemu?.ok).toBe(false);
    expect(checks.podman?.ok).toBe(true);
  });

  it('fails the disk check when df fails or prints something unexpected', async () => {
    const dataDir = tempDir();
    const failing = byId(
      await runDoctor(
        fakeRun({ ...healthy(dataDir), [`df --output=avail -B1 ${dataDir}`]: { code: 1, out: '' } })
          .run,
        { dataDir },
      ),
    );
    expect(failing.disk?.ok).toBe(false);
    const garbage = byId(
      await runDoctor(
        fakeRun({
          ...healthy(dataDir),
          [`df --output=avail -B1 ${dataDir}`]: { code: 0, out: 'Avail\nlots\n' },
        }).run,
        { dataDir },
      ),
    );
    expect(garbage.disk?.ok).toBe(false);
  });

  it('asks for 20 GB free by default, enough for a desktop build from an empty cache', async () => {
    const dataDir = tempDir();
    const df = (gb: number) => ({
      [`df --output=avail -B1 ${dataDir}`]: { code: 0, out: `Avail\n${String(gb * GB)}\n` },
    });
    const tight = byId(
      await runDoctor(fakeRun({ ...healthy(dataDir), ...df(15) }).run, { dataDir }),
    );
    expect(tight.disk?.ok).toBe(false);
    expect(tight.disk?.hint).toContain('20 GB');
    const enough = byId(
      await runDoctor(fakeRun({ ...healthy(dataDir), ...df(20) }).run, { dataDir }),
    );
    expect(enough.disk?.ok).toBe(true);
  });

  it('names the data directory in the disk hint and honours a custom minimum', async () => {
    const dataDir = tempDir();
    const replies = {
      ...healthy(dataDir),
      [`df --output=avail -B1 ${dataDir}`]: { code: 0, out: `Avail\n${String(3 * GB)}\n` },
    };
    const strict = byId(await runDoctor(fakeRun(replies).run, { dataDir, minFreeBytes: 4 * GB }));
    expect(strict.disk?.ok).toBe(false);
    expect(strict.disk?.hint).toContain(dataDir);
    expect(strict.disk?.hint).toContain('4 GB');
    const relaxed = byId(await runDoctor(fakeRun(replies).run, { dataDir, minFreeBytes: 2 * GB }));
    expect(relaxed.disk?.ok).toBe(true);
  });

  it('points at the ISOs of old builds when the disk is short', async () => {
    const dataDir = tempDir();
    const replies = {
      ...healthy(dataDir),
      [`df --output=avail -B1 ${dataDir}`]: { code: 0, out: `Avail\n${String(GB)}\n` },
    };
    const checks = byId(await runDoctor(fakeRun(replies).run, { dataDir }));
    expect(checks.disk?.hint).toMatch(
      /Each finished build keeps its ISO.*delete the builds you no longer need from the list of builds/,
    );
    expect(checks.disk?.hint).not.toMatch(/failed build/);
  });

  it('measures free space on the closest existing parent when the data directory does not exist yet', async () => {
    const parent = tempDir();
    const dataDir = join(parent, 'not', 'yet', 'created');
    const fake = fakeRun({ ...healthy(parent) });
    const checks = byId(await runDoctor(fake.run, { dataDir }));
    expect(fake.calls).toContain(`df --output=avail -B1 ${parent}`);
    expect(checks.disk?.ok).toBe(true);
  });

  it('runs the real commands by default and returns the six checks', async () => {
    const checks = await runDoctor(undefined, { dataDir: tempDir() });
    expect(checks.map((check) => check.id)).toEqual([
      'podman',
      'podman-rootless',
      'qemu',
      'kvm',
      'disk',
      'shellcheck',
    ]);
    for (const check of checks) expect(typeof check.ok).toBe('boolean');
  });
});

describe('resolveDataDir', () => {
  it('uses DISTRO_FORGE_DATA when it is set', () => {
    expect(resolveDataDir({ DISTRO_FORGE_DATA: '/srv/forge' })).toBe('/srv/forge');
  });

  it('defaults to ~/.local/share/distro-forge', () => {
    expect(resolveDataDir({})).toBe(join(homedir(), '.local', 'share', 'distro-forge'));
    expect(resolveDataDir({ DISTRO_FORGE_DATA: '' })).toBe(
      join(homedir(), '.local', 'share', 'distro-forge'),
    );
  });
});
