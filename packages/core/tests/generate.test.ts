import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultBlueprint, generateTree, isExecutablePath, type Blueprint } from '../src/index.js';
import { expectGolden } from './helpers/golden.js';
import { optionValue, runWithFakeCommands } from './helpers/shell.js';

const AUTO_CONFIG = 'auto/config';
const PACKAGE_LIST = 'config/package-lists/forge.list.chroot';
const REMOVE_HOOK = 'config/hooks/live/9000-remove-packages.chroot';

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
    const bp = blueprint((b) => { b.packages.add = ['vim', 'curl', 'htop', 'vim', 'curl']; });
    expect(file(bp, PACKAGE_LIST)).toBe('curl\nhtop\nvim\n');
  });

  it('omits the package list when nothing is added', () => {
    expect(generateTree(defaultBlueprint()).has(PACKAGE_LIST)).toBe(false);
  });

  it('purges removed packages from a chroot hook', () => {
    const bp = blueprint((b) => { b.packages.remove = ['nano', 'vim-tiny', 'nano']; });
    const run = runWithFakeCommands(file(bp, REMOVE_HOOK), ['apt-get']);
    expect(run.calls).toEqual([{ command: 'apt-get', args: ['purge', '-y', 'nano', 'vim-tiny'] }]);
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
    const run = runWithFakeCommands(file(defaultBlueprint(), AUTO_CONFIG), ['lb'], { args: ['--debug', '--verbose'] });
    expect(run.calls[0]?.args.slice(-2)).toEqual(['--debug', '--verbose']);
  });

  it('puts hostname, user, locale, keyboard and timezone in bootappend-live', () => {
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
        'components',
        'hostname=box.lan',
        'username=ana',
        'locales=es_ES.UTF-8',
        'keyboard-layouts=es',
        'timezone=Europe/Madrid',
      ]),
    );
  });

  it('keeps shell metacharacters in the mirror inert', () => {
    const mirror = "http://deb.example.org/debian/$(touch pwned)'`touch pwned2`";
    const bp = blueprint((b) => { b.base.mirror = mirror; });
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
