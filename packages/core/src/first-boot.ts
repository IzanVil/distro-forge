import type { Blueprint } from './blueprint.js';
import { LIB_DIR, SYSTEMD_DIR, include, type ConfigTree } from './tree.js';

const SCRIPTS_DIR = `${LIB_DIR}/first-boot.d`;
const RUNNER = `${LIB_DIR}/first-boot`;
const DONE_FLAG = '/var/lib/distro-forge/first-boot.done';
const WAIT = `${LIB_DIR}/wait-for-network`;
const WAIT_SECONDS = 120;

export function normalizeScript(content: string): string {
  let text = content.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!text.startsWith('#!')) text = `#!/bin/sh\n${text}`;
  if (!text.endsWith('\n')) text = `${text}\n`;
  return text;
}

const RUNNER_SCRIPT = [
  '#!/bin/sh',
  'set -u',
  `dir="\${1:-${SCRIPTS_DIR}}"`,
  'status=0',
  'for script in "$dir"/*.sh; do',
  '  [ -e "$script" ] || continue',
  '  name="${script##*/}"',
  '  echo "distro-forge: running $name"',
  '  if ! "$script"; then',
  '    echo "distro-forge: $name failed" >&2',
  '    status=1',
  '  fi',
  'done',
  'exit "$status"',
  '',
].join('\n');

const WAIT_SCRIPT = [
  '#!/bin/sh',
  'resolv="${1:-/etc/resolv.conf}"',
  `limit="\${2:-${WAIT_SECONDS}}"`,
  'tries=0',
  'while [ "$tries" -lt "$limit" ]; do',
  '  if [ -n "$(ip route show default 2>/dev/null; ip -6 route show default 2>/dev/null)" ] && grep -qs "^nameserver" "$resolv"; then',
  '    exit 0',
  '  fi',
  '  tries=$((tries + 1))',
  '  sleep 1',
  'done',
  'echo "distro-forge: no network after $limit seconds, running the scripts anyway" >&2',
  'exit 0',
  '',
].join('\n');

const UNIT = [
  '[Unit]',
  'Description=Distro Forge first-boot scripts',
  'Wants=network-online.target',
  'After=network-online.target multi-user.target',
  `ConditionPathExists=!${DONE_FLAG}`,
  '',
  '[Service]',
  'Type=oneshot',
  'StateDirectory=distro-forge',
  `ExecStartPre=${WAIT}`,
  `ExecStart=${RUNNER}`,
  `ExecStartPost=/usr/bin/touch ${DONE_FLAG}`,
  'RemainAfterExit=yes',
  '',
  '[Install]',
  'WantedBy=multi-user.target',
  '',
].join('\n');

export function addFirstBoot(tree: ConfigTree, bp: Blueprint): void {
  const scripts = bp.firstBoot.scripts;
  if (scripts.length === 0) return;
  const width = Math.max(2, String(scripts.length).length);
  scripts.forEach((script, index) => {
    const number = String(index + 1).padStart(width, '0');
    tree.set(include(`${SCRIPTS_DIR}/${number}-${script.name}.sh`), normalizeScript(script.content));
  });
  tree.set(include(RUNNER), RUNNER_SCRIPT);
  tree.set(include(WAIT), WAIT_SCRIPT);
  tree.set(include(`${SYSTEMD_DIR}/distro-forge-first-boot.service`), UNIT);
}
