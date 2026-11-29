import { SYSTEMD_DIR, include, type ConfigTree } from './tree.js';

export const BOOT_MARKER = 'DISTRO-FORGE-BOOT-OK';

export const SERIAL_CONSOLE_PARAMETERS = ['console=ttyS0,115200', 'console=tty0'];

const UNIT = [
  '[Unit]',
  'Description=Distro Forge boot marker',
  'After=multi-user.target',
  '',
  '[Service]',
  'Type=oneshot',
  `ExecStart=-/bin/sh -c 'echo ${BOOT_MARKER} > /dev/ttyS0'`,
  '',
  '[Install]',
  'WantedBy=multi-user.target',
  '',
].join('\n');

export function addBootMarker(tree: ConfigTree): void {
  tree.set(include(`${SYSTEMD_DIR}/distro-forge-boot-marker.service`), UNIT);
}
