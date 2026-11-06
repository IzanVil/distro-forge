export type ConfigTree = Map<string, string>;

export const HOOKS_DIR = 'config/hooks/live';
export const LIB_DIR = '/usr/local/lib/distro-forge';
export const SYSTEMD_DIR = '/etc/systemd/system';

const EXECUTABLE_PREFIXES = ['auto/', 'config/hooks/', `config/includes.chroot${LIB_DIR}/`];

export function include(path: string): string {
  return `config/includes.chroot${path}`;
}

export function isExecutablePath(path: string): boolean {
  return EXECUTABLE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareStrings);
}

export function lines(values: readonly string[]): string {
  return values.map((value) => `${value}\n`).join('');
}
