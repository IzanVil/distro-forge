import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export type FakeCall = { command: string; args: string[] };

export type FakeCommand = string | { name: string; stdout: string; status?: number };

export type ScriptFile = { content: string; executable?: boolean };

export type RunOptions = {
  args?: string[];
  env?: Record<string, string>;
  files?: Record<string, ScriptFile>;
  allowFailure?: boolean;
};

export type ScriptRun = {
  calls: FakeCall[];
  dir: string;
  status: number;
  stdout: string;
  stderr: string;
};

const FIELD = '\u001f';
const RECORD = '\u001e';

function installFake(bin: string, command: FakeCommand): void {
  const name = typeof command === 'string' ? command : command.name;
  const fake = join(bin, name);
  const lines = [
    '#!/bin/sh',
    `printf '%s${FIELD}' "${name}" "$@" >> "$FAKE_LOG"`,
    `printf '${RECORD}' >> "$FAKE_LOG"`,
  ];
  if (typeof command !== 'string') {
    const out = join(bin, `${name}.stdout`);
    writeFileSync(out, command.stdout);
    lines.push(`cat '${out}'`);
    if (command.status !== undefined) lines.push(`exit ${command.status}`);
  }
  writeFileSync(fake, `${lines.join('\n')}\n`);
  chmodSync(fake, 0o755);
}

export function runWithFakeCommands(
  script: string,
  commands: FakeCommand[],
  options: RunOptions = {},
): ScriptRun {
  const dir = mkdtempSync(join(tmpdir(), 'distro-forge-core-'));
  const bin = join(dir, '.fake-bin');
  const log = join(dir, '.calls.log');
  mkdirSync(bin);
  for (const command of commands) installFake(bin, command);
  for (const [path, file] of Object.entries(options.files ?? {})) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
    if (file.executable) chmodSync(target, 0o755);
  }
  const scriptPath = join(dir, '.script.sh');
  writeFileSync(scriptPath, script);
  const result = spawnSync('sh', [scriptPath, ...(options.args ?? [])], {
    cwd: dir,
    env: {
      ...process.env,
      ...options.env,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      FAKE_LOG: log,
    },
    encoding: 'utf8',
  });
  const status = result.status ?? -1;
  if (status !== 0 && !options.allowFailure) {
    throw new Error(`script exited ${status}: ${result.stderr}`);
  }
  const raw = existsSync(log) ? readFileSync(log, 'utf8') : '';
  const calls = raw
    .split(RECORD)
    .filter((record) => record !== '')
    .map((record) => {
      const [command = '', ...args] = record.split(FIELD).slice(0, -1);
      return { command, args };
    });
  return { calls, dir, status, stdout: result.stdout, stderr: result.stderr };
}

export function optionValue(args: string[], option: string): string | undefined {
  const index = args.indexOf(option);
  return index === -1 ? undefined : args[index + 1];
}
