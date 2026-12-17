import { describe, expect, it } from 'vitest';
import { type Blueprint, isExecutablePath } from '../src/index.js';
import { fileOf, treeOf } from './helpers/tree.js';

const ISOLINUX_CFG = 'config/bootloaders/isolinux/isolinux.cfg';
const GRUB_CONFIG_CFG = 'config/bootloaders/grub-pc/config.cfg';

function directives(content: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const [keyword = '', ...rest] = line.split(/\s+/);
    const key = keyword.toLowerCase();
    result.set(key, [...(result.get(key) ?? []), rest.join(' ')]);
  }
  return result;
}

function grubAssignments(content: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of content.split('\n')) {
    const match = /^set\s+([a-z_]+)=(\S+)$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) result.set(match[1], match[2]);
  }
  return result;
}

describe('ISOLINUX boot menu (BIOS)', () => {
  it('counts down 5 seconds and then boots the live entry', () => {
    const cfg = directives(fileOf(treeOf(), ISOLINUX_CFG));
    expect(cfg.get('timeout')).toEqual(['50']);
    expect(cfg.get('default')).toEqual(['live-amd64']);
    expect(cfg.get('ui')).toEqual(['vesamenu.c32']);
    expect(cfg.get('prompt')).toEqual(['0']);
  });

  it('keeps the live-build menu definitions', () => {
    expect(directives(fileOf(treeOf(), ISOLINUX_CFG)).get('include')).toEqual(['menu.cfg']);
  });
});

describe('GRUB boot menu (UEFI)', () => {
  it('counts down 5 seconds and then boots the first entry, which live-build makes the live system', () => {
    const vars = grubAssignments(fileOf(treeOf(), GRUB_CONFIG_CFG));
    expect(vars.get('timeout')).toBe('5');
    expect(vars.get('timeout_style')).toBe('menu');
    expect(vars.get('default')).toBe('0');
  });

  it('keeps the live-build theme and graphical terminal setup it replaces', () => {
    const cfg = fileOf(treeOf(), GRUB_CONFIG_CFG);
    expect(cfg).toMatch(/^source \/boot\/grub\/theme\.cfg$/m);
    expect(cfg).toMatch(/^terminal_output gfxterm$/m);
    expect(cfg).toMatch(/^insmod gfxterm$/m);
    expect(cfg).toMatch(/^if loadfont \$font ; then$/m);
  });
});

describe('boot menus for every desktop', () => {
  it.each(['kde', 'gnome', 'xfce', 'none'] as const)(
    'are generated for %s and are plain data files',
    (environment) => {
      const tree = treeOf((bp: Blueprint) => {
        bp.desktop = { environment, displayManager: environment === 'none' ? 'none' : 'lightdm' };
      });
      expect(tree.has(ISOLINUX_CFG)).toBe(true);
      expect(tree.has(GRUB_CONFIG_CFG)).toBe(true);
      expect(isExecutablePath(ISOLINUX_CFG)).toBe(false);
      expect(isExecutablePath(GRUB_CONFIG_CFG)).toBe(false);
    },
  );
});
