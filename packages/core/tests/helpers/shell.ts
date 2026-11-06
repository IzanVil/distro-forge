import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type FakeCall = { command: string; args: string[] };

export type ScriptRun = { calls: FakeCall[]; dir: string };

const FIELD = '\u001f';
const RECORD = '\u001e';

export function runWithFakeCommands(script: string, commands: string[], args: string[] = []): ScriptRun {
  const dir = mkdtempSync(join(tmpdir(), 'distro-forge-core-'));
  const bin = join(dir, 'bin');
  const log = join(dir, 'calls.log');
  mkdirSync(bin);
  for (const command of commands) {
    const fake = join(bin, command);
    writeFileSync(
      fake,
      `#!/bin/sh\nprintf '%s${FIELD}' "${command}" "$@" >> "$FAKE_LOG"\nprintf '${RECORD}' >> "$FAKE_LOG"\n`,
    );
    chmodSync(fake, 0o755);
  }
  const scriptPath = join(dir, 'script.sh');
  writeFileSync(scriptPath, script);
  execFileSync('sh', [scriptPath, ...args], {
    cwd: dir,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, FAKE_LOG: log },
    stdio: 'pipe',
  });
  const raw = existsSync(log) ? readFileSync(log, 'utf8') : '';
  const calls = raw
    .split(RECORD)
    .filter((record) => record !== '')
    .map((record) => {
      const [command = '', ...args] = record.split(FIELD).slice(0, -1);
      return { command, args };
    });
  return { calls, dir };
}

export function optionValue(args: string[], option: string): string | undefined {
  const index = args.indexOf(option);
  return index === -1 ? undefined : args[index + 1];
}
