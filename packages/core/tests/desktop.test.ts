import { describe, expect, it } from 'vitest';
import { runWithFakeCommands } from './helpers/shell.js';
import { fileOf, packageListLines, treeOf } from './helpers/tree.js';

const DESKTOP_LIST = 'config/package-lists/desktop.list.chroot';
const DM_PRESEED = 'config/preseed/display-manager.cfg.chroot';
const NO_DM_HOOK = 'config/hooks/live/9050-console-boot.chroot';
const DM_DEFAULT = 'config/includes.chroot/etc/X11/default-display-manager';
const DM_HOOK = 'config/hooks/live/9050-display-manager.chroot';

describe('desktop packages', () => {
  it.each([
    ['kde', 'sddm', 'task-kde-desktop'],
    ['gnome', 'gdm3', 'task-gnome-desktop'],
    ['xfce', 'lightdm', 'task-xfce-desktop'],
  ] as const)(
    '%s with %s installs %s and the display manager',
    (environment, displayManager, task) => {
      const tree = treeOf((bp) => {
        bp.desktop = { environment, displayManager };
      });
      expect(fileOf(tree, DESKTOP_LIST)).toBe(`${displayManager}\n${task}\n`);
    },
  );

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
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'kde', displayManager: 'lightdm' };
    });
    expect(fileOf(tree, DESKTOP_LIST)).toBe('lightdm\ntask-kde-desktop\n');
    expect(fileOf(tree, DM_PRESEED)).toBe(
      'lightdm shared/default-x-display-manager select lightdm\n',
    );
  });

  it.each([
    ['gnome', 'gdm3', '/usr/sbin/gdm3'],
    ['xfce', 'lightdm', '/usr/sbin/lightdm'],
    ['kde', 'sddm', '/usr/bin/sddm'],
  ] as const)(
    '%s with %s makes it the display manager systemd starts',
    (environment, displayManager, daemon) => {
      const tree = treeOf((bp) => {
        bp.desktop = { environment, displayManager };
      });
      expect(fileOf(tree, DM_DEFAULT)).toBe(`${daemon}\n`);
      const run = runWithFakeCommands(fileOf(tree, DM_HOOK), ['ln']);
      expect(run.calls).toEqual([
        {
          command: 'ln',
          args: [
            '-sf',
            `/usr/lib/systemd/system/${displayManager}.service`,
            '/etc/systemd/system/display-manager.service',
          ],
        },
      ]);
    },
  );

  it('boots to the console when a desktop has no display manager', () => {
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'xfce', displayManager: 'none' };
    });
    expect(fileOf(tree, DESKTOP_LIST)).toBe('task-xfce-desktop\n');
    expect(tree.has(DM_PRESEED)).toBe(false);
    expect(tree.has(DM_DEFAULT)).toBe(false);
    expect(tree.has(DM_HOOK)).toBe(false);
    const run = runWithFakeCommands(fileOf(tree, NO_DM_HOOK), ['systemctl']);
    expect(run.calls).toEqual([
      { command: 'systemctl', args: ['set-default', 'multi-user.target'] },
    ]);
  });

  it('sets up no display manager that the Blueprint removes, so no link points at a service that is gone', () => {
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'kde', displayManager: 'sddm' };
      bp.packages.remove = ['sddm'];
    });
    expect(tree.has(DM_PRESEED)).toBe(false);
    expect(tree.has(DM_DEFAULT)).toBe(false);
    expect(tree.has(DM_HOOK)).toBe(false);
    expect(tree.has(NO_DM_HOOK)).toBe(false);
  });

  it('keeps the console-boot hook out of trees with a display manager', () => {
    expect(treeOf().has(NO_DM_HOOK)).toBe(false);
  });
});

describe('welcome windows', () => {
  const WELCOME_RC = 'config/includes.chroot/etc/skel/.config/plasma-welcomerc';
  const NO_WELCOME = 'config/includes.chroot/etc/dconf/db/local.d/01-distro-forge-welcome';

  it('keeps Plasma Welcome from opening on every live boot, while leaving it installed', () => {
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'kde', displayManager: 'sddm' };
    });
    expect(fileOf(tree, WELCOME_RC)).toBe(
      '[General]\nLastSeenVersion=6.0.0\nShowUpdatePage=false\n',
    );
  });

  it('marks the GNOME welcome dialog as already shown, so its tour does not open on every live boot', () => {
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'gnome', displayManager: 'gdm3' };
    });
    expect(fileOf(tree, NO_WELCOME)).toBe(
      "[org/gnome/shell]\nwelcome-dialog-last-shown-version='999'\n",
    );
    expect(tree.has('config/includes.chroot/etc/dconf/profile/user')).toBe(true);
    expect(tree.has('config/hooks/live/9200-dconf-update.chroot')).toBe(true);
  });

  it('adds neither file to the other desktops', () => {
    for (const environment of ['xfce', 'none'] as const) {
      const tree = treeOf((bp) => {
        bp.desktop = { environment, displayManager: environment === 'none' ? 'none' : 'lightdm' };
      });
      expect(tree.has(WELCOME_RC)).toBe(false);
      expect(tree.has(NO_WELCOME)).toBe(false);
    }
    expect(
      treeOf((bp) => {
        bp.desktop = { environment: 'gnome', displayManager: 'gdm3' };
      }).has(WELCOME_RC),
    ).toBe(false);
  });
});
