import type { Blueprint } from './blueprint.js';
import { shellQuote } from './shell.js';
import { type ConfigTree, HOOKS_DIR, include, LIB_DIR, SYSTEMD_DIR } from './tree.js';

const SCRIPTS_DIR = `${LIB_DIR}/first-boot.d`;
const RUNNER = `${LIB_DIR}/first-boot`;
const DONE_FLAG = '/var/lib/distro-forge/first-boot.done';
const WAIT = `${LIB_DIR}/wait-for-network`;
const WAIT_SECONDS = 120;
const CHECK_HOOK = `${HOOKS_DIR}/9910-check-first-boot.chroot`;
const SERVICE_PATH = [
  '/usr/local/sbin',
  '/usr/local/bin',
  '/usr/sbin',
  '/usr/bin',
  '/sbin',
  '/bin',
];

type Interpreter = { path: string } | { command: string };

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

function interpreterOf(script: string): Interpreter | undefined {
  const [program, ...rest] = (script.split('\n', 1)[0] ?? '')
    .slice(2)
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  if (program === undefined || program === '/bin/sh') return undefined;
  if (program.split('/').at(-1) !== 'env') return { path: program };
  const command = rest.find((word) => !word.startsWith('-') && !word.includes('='));
  return command === undefined ? undefined : { command };
}

function interpreterCheck(name: string, interpreter: Interpreter): string[] {
  const needs = 'path' in interpreter ? interpreter.path : interpreter.command;
  const error = `E: The first-boot script "${name}" needs ${needs}, which is not in the image. Add the package that provides it.`;
  const found =
    'path' in interpreter
      ? `[ -x "$root"${shellQuote(interpreter.path)} ]`
      : `found ${shellQuote(interpreter.command)}`;
  return [`if ! ${found}; then`, `  echo ${shellQuote(error)}`, '  status=1', 'fi'];
}

function checkHook(checks: string[]): string {
  return [
    '#!/bin/sh',
    'root="${1:-}"',
    'status=0',
    'found() {',
    `  for dir in ${SERVICE_PATH.join(' ')}; do`,
    '    [ -x "$root$dir/$1" ] && return 0',
    '  done',
    '  return 1',
    '}',
    ...checks,
    'exit "$status"',
    '',
  ].join('\n');
}

export function addFirstBoot(tree: ConfigTree, bp: Blueprint): void {
  const scripts = bp.firstBoot.scripts;
  if (scripts.length === 0) return;
  const width = Math.max(2, String(scripts.length).length);
  const checks: string[] = [];
  scripts.forEach((script, index) => {
    const number = String(index + 1).padStart(width, '0');
    const content = normalizeScript(script.content);
    tree.set(include(`${SCRIPTS_DIR}/${number}-${script.name}.sh`), content);
    const interpreter = interpreterOf(content);
    if (interpreter !== undefined) checks.push(...interpreterCheck(script.name, interpreter));
  });
  if (checks.length > 0) tree.set(CHECK_HOOK, checkHook(checks));
  tree.set(include(RUNNER), RUNNER_SCRIPT);
  tree.set(include(WAIT), WAIT_SCRIPT);
  tree.set(include(`${SYSTEMD_DIR}/distro-forge-first-boot.service`), UNIT);
}
