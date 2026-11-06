import type { Blueprint } from './blueprint.js';
import { shellQuote, shellScript } from './shell.js';

export type ConfigTree = Map<string, string>;

const EXECUTABLE_PREFIXES = ['auto/', 'config/hooks/'];

export function isExecutablePath(path: string): boolean {
  return EXECUTABLE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function bootParameters(bp: Blueprint): string[] {
  return [
    'boot=live',
    'components',
    `hostname=${bp.system.hostname}`,
    `username=${bp.system.liveUser}`,
    `locales=${bp.system.locale}`,
    `keyboard-layouts=${bp.system.keyboard}`,
    `timezone=${bp.system.timezone}`,
  ];
}

function autoConfig(bp: Blueprint): string {
  const options: [string, string][] = [
    ['--mode', 'debian'],
    ['--distribution', bp.base.release],
    ['--architectures', bp.base.arch],
    ['--binary-images', 'iso-hybrid'],
    ['--debian-installer', 'none'],
    ['--mirror-bootstrap', bp.base.mirror],
    ['--mirror-chroot', bp.base.mirror],
    ['--mirror-binary', bp.base.mirror],
    ['--bootappend-live', bootParameters(bp).join(' ')],
  ];
  const lines = options.map(([option, value]) => `  ${option} ${shellQuote(value)} \\`);
  return shellScript(['lb config noauto \\', ...lines, '  "${@}"']);
}

function addBase(tree: ConfigTree, bp: Blueprint): void {
  tree.set('auto/config', autoConfig(bp));
  const add = sortedUnique(bp.packages.add);
  if (add.length > 0) {
    tree.set('config/package-lists/forge.list.chroot', `${add.join('\n')}\n`);
  }
  const remove = sortedUnique(bp.packages.remove);
  if (remove.length > 0) {
    tree.set(
      'config/hooks/live/9000-remove-packages.chroot',
      shellScript([`apt-get purge -y ${remove.map(shellQuote).join(' ')}`]),
    );
  }
}

function sortTree(tree: ConfigTree): ConfigTree {
  return new Map([...tree.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function generateTree(bp: Blueprint): ConfigTree {
  const tree: ConfigTree = new Map();
  addBase(tree, bp);
  return sortTree(tree);
}
