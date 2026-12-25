import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Blueprint, defaultBlueprint, generateTree, isExecutablePath } from '../src/index.js';
import { expectGolden } from './helpers/golden.js';
import { optionValue, runWithFakeCommands } from './helpers/shell.js';
import { packageListLines } from './helpers/tree.js';

const AUTO_CONFIG = 'auto/config';
const PACKAGE_LIST = 'config/package-lists/forge.list.chroot';
const REMOVE_HOOK = 'config/hooks/live/9000-remove-packages.chroot';
const LIVE_USER_HOOK = 'config/hooks/live/9900-check-live-user.chroot';
const TIMEZONE_HOOK = 'config/hooks/live/9010-timezone.chroot';

function blueprint(change: (bp: Blueprint) => void = () => {}): Blueprint {
  const bp = defaultBlueprint();
  change(bp);
  return bp;
}

function file(bp: Blueprint, path: string): string {
  const content = generateTree(bp).get(path);
  if (content === undefined) throw new Error(`missing ${path}`);
  return content;
}

function lbConfigArgs(bp: Blueprint): string[] {
  const run = runWithFakeCommands(file(bp, AUTO_CONFIG), ['lb']);
  expect(run.calls).toHaveLength(1);
  const [call] = run.calls;
  expect(call?.command).toBe('lb');
  expect(call?.args[0]).toBe('config');
  return call?.args ?? [];
}

describe('generateTree base tree', () => {
  it('matches the golden tree for the default blueprint', () => {
    expectGolden('default-base.json', generateTree(defaultBlueprint()));
  });

  it('is deterministic and does not mutate the blueprint', () => {
    const bp = blueprint((b) => {
      b.packages.add = ['vim', 'htop'];
      b.packages.remove = ['nano'];
    });
    const snapshot = structuredClone(bp);
    const first = [...generateTree(bp).entries()];
    const second = [...generateTree(bp).entries()];
    expect(second).toEqual(first);
    expect(bp).toEqual(snapshot);
  });

  it('writes added packages sorted and without duplicates', () => {
    const bp = blueprint((b) => {
      b.packages.add = ['vim', 'curl', 'htop', 'vim', 'curl'];
    });
    expect(file(bp, PACKAGE_LIST)).toBe('curl\nhtop\nvim\n');
  });

  it('omits the package list when nothing is added', () => {
    expect(generateTree(defaultBlueprint()).has(PACKAGE_LIST)).toBe(false);
  });

  it('purges removed packages from a chroot hook', () => {
    const bp = blueprint((b) => {
      b.packages.remove = ['nano', 'vim-tiny', 'nano'];
    });
    const run = runWithFakeCommands(file(bp, REMOVE_HOOK), ['apt-get']);
    expect(run.calls).toEqual([{ command: 'apt-get', args: ['purge', '-y', 'nano', 'vim-tiny'] }]);
  });

  it('stops the build when an installed package already created the live user, since live-config would then create none', () => {
    const taken = blueprint((b) => {
      b.system.liveUser = 'sddm';
    });
    const stopped = runWithFakeCommands(
      file(taken, LIVE_USER_HOOK),
      [{ name: 'getent', stdout: 'sddm:x:110:118::/var/lib/sddm:/bin/false\n' }],
      { allowFailure: true },
    );
    expect(stopped.calls).toEqual([{ command: 'getent', args: ['passwd', 'sddm'] }]);
    expect(stopped.status).toBe(1);
    expect(stopped.stdout).toBe(
      'E: An installed package already created an account or group called "sddm", so live-config would not create the live user. Choose another name for the live user.\n',
    );
    const free = blueprint((b) => {
      b.system.liveUser = 'ana';
    });
    const passed = runWithFakeCommands(file(free, LIVE_USER_HOOK), [
      { name: 'getent', stdout: '', status: 2 },
    ]);
    expect(passed.calls).toEqual([
      { command: 'getent', args: ['passwd', 'ana'] },
      { command: 'getent', args: ['group', 'ana'] },
    ]);
    expect(passed.stdout).toBe('');
  });

  it('stops the build when the live user has the name of a group, since adduser would refuse it', () => {
    const bp = blueprint((b) => {
      b.system.liveUser = 'tty';
    });
    const run = runWithFakeCommands(file(bp, LIVE_USER_HOOK), [], { allowFailure: true });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('account or group called "tty"');
  });

  it('omits the remove hook when nothing is removed', () => {
    expect(generateTree(defaultBlueprint()).has(REMOVE_HOOK)).toBe(false);
  });

  it('configures live-build with the release, amd64 and the mirror', () => {
    const bp = blueprint((b) => {
      b.base.release = 'bookworm';
      b.base.mirror = 'https://mirror.example.org/debian';
    });
    const args = lbConfigArgs(bp);
    expect(optionValue(args, '--distribution')).toBe('bookworm');
    expect(optionValue(args, '--architectures')).toBe('amd64');
    expect(optionValue(args, '--mirror-bootstrap')).toBe('https://mirror.example.org/debian');
    expect(optionValue(args, '--mirror-chroot')).toBe('https://mirror.example.org/debian');
    expect(optionValue(args, '--mirror-binary')).toBe('https://mirror.example.org/debian');
  });

  it('passes extra lb config arguments through', () => {
    const run = runWithFakeCommands(file(defaultBlueprint(), AUTO_CONFIG), ['lb'], {
      args: ['--debug', '--verbose'],
    });
    expect(run.calls[0]?.args.slice(-2)).toEqual(['--debug', '--verbose']);
  });

  it('puts hostname, user, locale and keyboard in bootappend-live and keeps live-config away from the time zone', () => {
    const bp = blueprint((b) => {
      b.system = {
        hostname: 'box.lan',
        liveUser: 'ana',
        timezone: 'Europe/Madrid',
        keyboard: 'es',
        locale: 'es_ES.UTF-8',
      };
    });
    const params = (optionValue(lbConfigArgs(bp), '--bootappend-live') ?? '').split(' ');
    expect(params).toEqual(
      expect.arrayContaining([
        'boot=live',
        'nocomponents=tzdata',
        'hostname=box.lan',
        'username=ana',
        'locales=es_ES.UTF-8',
        'keyboard-layouts=es',
      ]),
    );
    expect(params).not.toContain('components');
    expect(params.filter((param) => param.startsWith('timezone='))).toEqual([]);
  });

  it.each(['none', 'kde'] as const)(
    'installs console-setup, without which live-config cannot apply the keyboard to the console (%s)',
    (environment) => {
      const tree = generateTree(
        blueprint((b) => {
          b.desktop = { environment, displayManager: environment === 'none' ? 'none' : 'sddm' };
        }),
      );
      expect(packageListLines(tree)).toContain('console-setup');
    },
  );

  it('sets the time zone in the image, also one with three parts that live-config would cut to two', () => {
    for (const timezone of ['Europe/Madrid', 'America/Argentina/Buenos_Aires', 'UTC']) {
      const bp = blueprint((b) => {
        b.system.timezone = timezone;
      });
      const run = runWithFakeCommands(file(bp, TIMEZONE_HOOK), ['ln'], {
        args: ['root'],
        files: { 'root/etc/.keep': { content: '' } },
      });
      expect(run.calls, timezone).toEqual([
        { command: 'ln', args: ['-sf', `/usr/share/zoneinfo/${timezone}`, 'root/etc/localtime'] },
      ]);
      expect(readFileSync(join(run.dir, 'root/etc/timezone'), 'utf8'), timezone).toBe(
        `${timezone}\n`,
      );
    }
  });

  it.each(['bookworm', 'trixie'])(
    'labels the ISO as Distro Forge and not as a Debian or Debian Live project image (%s)',
    (release) => {
      const args = lbConfigArgs(
        blueprint((b) => {
          b.base.release = release;
        }),
      );
      expect(optionValue(args, '--iso-application')).toBe('Distro Forge');
      expect(optionValue(args, '--iso-publisher')).toBe('Distro Forge');
      expect(optionValue(args, '--iso-volume')).toBe('DISTRO_FORGE');
    },
  );

  it('takes firmware from non-free-firmware when the blueprint asks for it, and only main otherwise', () => {
    const withFirmware = lbConfigArgs(
      blueprint((b) => {
        b.base.nonFreeFirmware = true;
      }),
    );
    expect(optionValue(withFirmware, '--archive-areas')).toBe('main non-free-firmware');
    const without = lbConfigArgs(
      blueprint((b) => {
        b.base.nonFreeFirmware = false;
      }),
    );
    expect(without).not.toContain('--archive-areas');
  });

  it('compresses the system image with zstd at level 9, which builds minutes faster than xz', () => {
    const args = lbConfigArgs(blueprint());
    expect(optionValue(args, '--chroot-squashfs-compression-type')).toBe('zstd');
    expect(optionValue(args, '--chroot-squashfs-compression-level')).toBe('9');
  });

  it('keeps shell metacharacters in the mirror inert', () => {
    const mirror = "http://deb.example.org/debian/$(touch pwned)'`touch pwned2`";
    const bp = blueprint((b) => {
      b.base.mirror = mirror;
    });
    const run = runWithFakeCommands(file(bp, AUTO_CONFIG), ['lb']);
    expect(optionValue(run.calls[0]?.args ?? [], '--mirror-bootstrap')).toBe(mirror);
    expect(existsSync(join(run.dir, 'pwned'))).toBe(false);
    expect(existsSync(join(run.dir, 'pwned2'))).toBe(false);
  });
});

describe('isExecutablePath', () => {
  it('marks auto scripts and hooks executable and data files not', () => {
    expect(isExecutablePath(AUTO_CONFIG)).toBe(true);
    expect(isExecutablePath(REMOVE_HOOK)).toBe(true);
    expect(isExecutablePath(PACKAGE_LIST)).toBe(false);
  });
});
