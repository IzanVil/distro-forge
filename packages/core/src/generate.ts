import { addAppearance } from './appearance.js';
import type { Blueprint } from './blueprint.js';
import { addBootMarker, SERIAL_CONSOLE_PARAMETERS } from './boot-marker.js';
import { addBootloaders } from './bootloader.js';
import { addDesktop } from './desktop.js';
import { addFirstBoot } from './first-boot.js';
import { shellQuote, shellScript } from './shell.js';
import {
  type ConfigTree,
  compareStrings,
  HOOKS_DIR,
  include,
  lines,
  SYSTEMD_DIR,
  sortedUnique,
} from './tree.js';

export { type ConfigTree, isExecutablePath } from './tree.js';

export function bootParameters(bp: Blueprint): string[] {
  return [
    'boot=live',
    'nocomponents=tzdata',
    `hostname=${bp.system.hostname}`,
    `username=${bp.system.liveUser}`,
    `locales=${bp.system.locale}`,
    `keyboard-layouts=${bp.system.keyboard}`,
    ...SERIAL_CONSOLE_PARAMETERS,
  ];
}

function archiveAreas(bp: Blueprint): [string, string][] {
  return bp.base.nonFreeFirmware ? [['--archive-areas', 'main non-free-firmware']] : [];
}

function autoConfig(bp: Blueprint): string {
  const options: [string, string][] = [
    ['--mode', 'debian'],
    ['--distribution', bp.base.release],
    ...archiveAreas(bp),
    ['--architectures', bp.base.arch],
    ['--binary-images', 'iso-hybrid'],
    ['--iso-application', 'Distro Forge'],
    ['--iso-publisher', 'Distro Forge'],
    ['--iso-volume', 'DISTRO_FORGE'],
    ['--chroot-squashfs-compression-type', 'zstd'],
    ['--chroot-squashfs-compression-level', '9'],
    ['--debian-installer', 'none'],
    ['--mirror-bootstrap', bp.base.mirror],
    ['--mirror-chroot', bp.base.mirror],
    ['--mirror-binary', bp.base.mirror],
    ['--bootappend-live', bootParameters(bp).join(' ')],
  ];
  const optionLines = options.map(([option, value]) => `  ${option} ${shellQuote(value)} \\`);
  return shellScript(['lb config noauto \\', ...optionLines, '  "${@}"']);
}

function addBase(tree: ConfigTree, bp: Blueprint): void {
  tree.set('auto/config', autoConfig(bp));
  const add = sortedUnique(bp.packages.add);
  if (add.length > 0) {
    tree.set('config/package-lists/forge.list.chroot', lines(add));
  }
  tree.set('config/package-lists/console.list.chroot', lines(['console-setup']));
  const remove = sortedUnique(bp.packages.remove);
  if (remove.length > 0) {
    tree.set(
      `${HOOKS_DIR}/9000-remove-packages.chroot`,
      shellScript([`apt-get purge -y ${remove.map(shellQuote).join(' ')}`]),
    );
  }
}

function addTimezone(tree: ConfigTree, bp: Blueprint): void {
  tree.set(
    `${HOOKS_DIR}/9010-timezone.chroot`,
    shellScript([
      'root=${1:-}',
      `ln -sf ${shellQuote(`/usr/share/zoneinfo/${bp.system.timezone}`)} "$root/etc/localtime"`,
      `printf '%s\\n' ${shellQuote(bp.system.timezone)} > "$root/etc/timezone"`,
    ]),
  );
}

function addLiveUserCheck(tree: ConfigTree, bp: Blueprint): void {
  const user = bp.system.liveUser;
  const error = `E: An installed package already created an account or group called "${user}", so live-config would not create the live user. Choose another name for the live user.`;
  tree.set(
    `${HOOKS_DIR}/9900-check-live-user.chroot`,
    shellScript([
      `if getent passwd ${shellQuote(user)} >/dev/null || getent group ${shellQuote(user)} >/dev/null`,
      'then',
      `  echo ${shellQuote(error)}`,
      '  exit 1',
      'fi',
    ]),
  );
}

function addServiceEnableHook(tree: ConfigTree): void {
  const unitDir = `${include(SYSTEMD_DIR)}/`;
  const units = [...tree.keys()]
    .filter((path) => path.startsWith(unitDir) && path.endsWith('.service'))
    .map((path) => path.slice(unitDir.length))
    .sort(compareStrings);
  if (units.length === 0) return;
  tree.set(
    `${HOOKS_DIR}/9100-enable-services.chroot`,
    shellScript([`systemctl enable ${units.join(' ')}`]),
  );
}

function sortTree(tree: ConfigTree): ConfigTree {
  return new Map([...tree.entries()].sort(([a], [b]) => compareStrings(a, b)));
}

export function generateTree(bp: Blueprint): ConfigTree {
  const tree: ConfigTree = new Map();
  addBase(tree, bp);
  addTimezone(tree, bp);
  addLiveUserCheck(tree, bp);
  addDesktop(tree, bp);
  addAppearance(tree, bp);
  addFirstBoot(tree, bp);
  addBootMarker(tree);
  addBootloaders(tree, bp);
  addServiceEnableHook(tree);
  return sortTree(tree);
}
