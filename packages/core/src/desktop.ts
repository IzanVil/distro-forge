import type { Blueprint } from './blueprint.js';
import { shellScript } from './shell.js';
import { HOOKS_DIR, include, lines, sortedUnique, type ConfigTree } from './tree.js';

const DESKTOP_TASKS = {
  kde: 'task-kde-desktop',
  gnome: 'task-gnome-desktop',
  xfce: 'task-xfce-desktop',
} as const;

const DISPLAY_MANAGER_DAEMONS = {
  sddm: '/usr/bin/sddm',
  gdm3: '/usr/sbin/gdm3',
  lightdm: '/usr/sbin/lightdm',
} as const;

export function addDesktop(tree: ConfigTree, bp: Blueprint): void {
  const { environment, displayManager } = bp.desktop;
  if (environment === 'none') return;
  const packages: string[] = [DESKTOP_TASKS[environment]];
  if (displayManager === 'none') {
    tree.set(`${HOOKS_DIR}/9050-console-boot.chroot`, shellScript(['systemctl set-default multi-user.target']));
  } else {
    packages.push(displayManager);
    tree.set(
      'config/preseed/display-manager.cfg.chroot',
      `${displayManager} shared/default-x-display-manager select ${displayManager}\n`,
    );
    tree.set(include('/etc/X11/default-display-manager'), `${DISPLAY_MANAGER_DAEMONS[displayManager]}\n`);
    tree.set(
      `${HOOKS_DIR}/9050-display-manager.chroot`,
      shellScript([
        `ln -sf /usr/lib/systemd/system/${displayManager}.service /etc/systemd/system/display-manager.service`,
      ]),
    );
  }
  tree.set('config/package-lists/desktop.list.chroot', lines(sortedUnique(packages)));
}
