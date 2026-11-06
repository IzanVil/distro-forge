import { describe, expect, it } from 'vitest';
import { fileOf, packageListLines, treeOf } from './helpers/tree.js';
import { runWithFakeCommands } from './helpers/shell.js';

const DESKTOP_LIST = 'config/package-lists/desktop.list.chroot';
const DM_PRESEED = 'config/preseed/display-manager.cfg.chroot';
const NO_DM_HOOK = 'config/hooks/live/9050-console-boot.chroot';

describe('desktop packages', () => {
  it.each([
    ['kde', 'sddm', 'task-kde-desktop'],
    ['gnome', 'gdm3', 'task-gnome-desktop'],
    ['xfce', 'lightdm', 'task-xfce-desktop'],
  ] as const)('%s with %s installs %s and the display manager', (environment, displayManager, task) => {
    const tree = treeOf((bp) => { bp.desktop = { environment, displayManager }; });
    expect(fileOf(tree, DESKTOP_LIST)).toBe(`${displayManager}\n${task}\n`);
  });

  it('installs no task-* package without a desktop environment', () => {
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'none', displayManager: 'none' };
      bp.packages.add = ['htop'];
    });
    expect(tree.has(DESKTOP_LIST)).toBe(false);
    expect(packageListLines(tree).filter((line) => line.startsWith('task-'))).toEqual([]);
    expect(tree.has(DM_PRESEED)).toBe(false);
  });

  it('preseeds the chosen display manager as the default one', () => {
    const tree = treeOf((bp) => { bp.desktop = { environment: 'kde', displayManager: 'lightdm' }; });
    expect(fileOf(tree, DESKTOP_LIST)).toBe('lightdm\ntask-kde-desktop\n');
    expect(fileOf(tree, DM_PRESEED)).toBe('lightdm shared/default-x-display-manager select lightdm\n');
  });

  it('boots to the console when a desktop has no display manager', () => {
    const tree = treeOf((bp) => { bp.desktop = { environment: 'xfce', displayManager: 'none' }; });
    expect(fileOf(tree, DESKTOP_LIST)).toBe('task-xfce-desktop\n');
    expect(tree.has(DM_PRESEED)).toBe(false);
    const run = runWithFakeCommands(fileOf(tree, NO_DM_HOOK), ['systemctl']);
    expect(run.calls).toEqual([{ command: 'systemctl', args: ['set-default', 'multi-user.target'] }]);
  });

  it('keeps the console-boot hook out of trees with a display manager', () => {
    expect(treeOf().has(NO_DM_HOOK)).toBe(false);
  });
});
