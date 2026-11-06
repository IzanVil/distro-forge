import type { Blueprint } from './blueprint.js';
import { shellScript } from './shell.js';
import { HOOKS_DIR, lines, sortedUnique, type ConfigTree } from './tree.js';

const DESKTOP_TASKS = {
  kde: 'task-kde-desktop',
  gnome: 'task-gnome-desktop',
  xfce: 'task-xfce-desktop',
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
  }
  tree.set('config/package-lists/desktop.list.chroot', lines(sortedUnique(packages)));
}
