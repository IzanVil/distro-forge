import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type ConfigTree, isExecutablePath } from '../src/index.js';
import { runWithFakeCommands, type ScriptFile } from './helpers/shell.js';
import { fileOf, treeOf } from './helpers/tree.js';

const SCRIPTS_DIR = 'config/includes.chroot/usr/local/lib/distro-forge/first-boot.d/';
const RUNNER = 'config/includes.chroot/usr/local/lib/distro-forge/first-boot';
const UNIT = 'config/includes.chroot/etc/systemd/system/distro-forge-first-boot.service';
const SERVICES_HOOK = 'config/hooks/live/9100-enable-services.chroot';
const WAIT = 'config/includes.chroot/usr/local/lib/distro-forge/wait-for-network';
const ROUTE = { name: 'ip', stdout: 'default via 10.0.2.2 dev ens3\n' };
const CHECK_HOOK = 'config/hooks/live/9910-check-first-boot.chroot';

function scriptPaths(tree: ConfigTree): string[] {
  return [...tree.keys()].filter((path) => path.startsWith(SCRIPTS_DIR));
}

function scripts(...entries: [string, string][]) {
  return (bp: { firstBoot: { scripts: { name: string; content: string }[] } }) => {
    bp.firstBoot.scripts = entries.map(([name, content]) => ({ name, content }));
  };
}

describe('first-boot scripts', () => {
  it('numbers scripts in blueprint order, not alphabetical order', () => {
    const tree = treeOf(scripts(['zeta', 'echo z\n'], ['alpha', 'echo a\n'], ['mid', 'echo m\n']));
    expect(scriptPaths(tree)).toEqual([
      `${SCRIPTS_DIR}01-zeta.sh`,
      `${SCRIPTS_DIR}02-alpha.sh`,
      `${SCRIPTS_DIR}03-mid.sh`,
    ]);
  });

  it('widens the numbering so lexical order still matches past 99 scripts', () => {
    const entries = Array.from({ length: 100 }, (_, i): [string, string] => [`s${i}`, 'true\n']);
    const paths = scriptPaths(treeOf(scripts(...entries)));
    expect(paths[0]).toBe(`${SCRIPTS_DIR}001-s0.sh`);
    expect(paths[99]).toBe(`${SCRIPTS_DIR}100-s99.sh`);
    expect([...paths].sort()).toEqual(paths);
  });

  it('converts CRLF to LF and leaves no carriage return anywhere in the tree', () => {
    const tree = treeOf(
      scripts(
        ['setup', '#!/bin/bash\r\necho one\r\necho two\r\n'],
        ['legacy', 'echo old\rexit 0\r'],
      ),
    );
    expect(fileOf(tree, `${SCRIPTS_DIR}01-setup.sh`)).toBe('#!/bin/bash\necho one\necho two\n');
    expect(fileOf(tree, `${SCRIPTS_DIR}02-legacy.sh`)).toBe('#!/bin/sh\necho old\nexit 0\n');
    expect([...tree.values()].filter((content) => content.includes('\r'))).toEqual([]);
  });

  it('adds #!/bin/sh to scripts without a shebang and keeps existing ones', () => {
    const tree = treeOf(
      scripts(['plain', 'echo hi'], ['py', '#!/usr/bin/env python3\nprint(1)\n']),
    );
    expect(fileOf(tree, `${SCRIPTS_DIR}01-plain.sh`)).toBe('#!/bin/sh\necho hi\n');
    expect(fileOf(tree, `${SCRIPTS_DIR}02-py.sh`)).toBe('#!/usr/bin/env python3\nprint(1)\n');
  });

  it('strips a UTF-8 byte order mark so the shebang stays first', () => {
    const tree = treeOf(scripts(['bom', '﻿#!/bin/bash\necho x\n']));
    expect(fileOf(tree, `${SCRIPTS_DIR}01-bom.sh`)).toBe('#!/bin/bash\necho x\n');
  });

  it('marks scripts and the runner executable', () => {
    const tree = treeOf(scripts(['a', 'true\n']));
    expect(isExecutablePath(`${SCRIPTS_DIR}01-a.sh`)).toBe(true);
    expect(isExecutablePath(RUNNER)).toBe(true);
    expect(isExecutablePath(UNIT)).toBe(false);
    expect(tree.has(RUNNER)).toBe(true);
  });

  it('runs every script in order and reports failure without stopping', () => {
    const tree = treeOf(
      scripts(
        ['first', 'echo first >> order.log\n'],
        ['broken', 'echo broken >> order.log\nexit 3\n'],
        ['last', 'echo last >> order.log\n'],
      ),
    );
    const files: Record<string, ScriptFile> = {};
    for (const path of scriptPaths(tree)) {
      files[`first-boot.d/${path.slice(SCRIPTS_DIR.length)}`] = {
        content: fileOf(tree, path),
        executable: true,
      };
    }
    const run = runWithFakeCommands(fileOf(tree, RUNNER), [], {
      args: ['first-boot.d'],
      files,
      allowFailure: true,
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('02-broken.sh');
    expect(readFileSync(join(run.dir, 'order.log'), 'utf8')).toBe('first\nbroken\nlast\n');
  });

  it('installs a oneshot systemd unit that runs the runner and is enabled by a hook', () => {
    const tree = treeOf(scripts(['a', 'true\n']));
    const unit = fileOf(tree, UNIT);
    expect(unit).toMatch(/^Type=oneshot$/m);
    expect(unit).toMatch(/^ExecStart=\/usr\/local\/lib\/distro-forge\/first-boot$/m);
    expect(unit).toMatch(/^WantedBy=multi-user\.target$/m);
    const run = runWithFakeCommands(fileOf(tree, SERVICES_HOOK), ['systemctl']);
    expect(run.calls).toHaveLength(1);
    expect(run.calls[0]?.command).toBe('systemctl');
    expect(run.calls[0]?.args[0]).toBe('enable');
    expect(run.calls[0]?.args).toContain('distro-forge-first-boot.service');
  });

  it('starts after multi-user.target, so a slow script never holds up the boot or the boot marker', () => {
    const unit = fileOf(treeOf(scripts(['a', 'sleep 900\n'])), UNIT);
    const after = [...unit.matchAll(/^After=(.*)$/gm)].flatMap((line) =>
      (line[1] ?? '').split(/\s+/),
    );
    const before = [...unit.matchAll(/^Before=(.*)$/gm)].flatMap((line) =>
      (line[1] ?? '').split(/\s+/),
    );
    expect(after).toContain('multi-user.target');
    expect(before).not.toContain('multi-user.target');
  });

  it('waits for the network before the scripts, since without NetworkManager network-online.target does not wait for DHCP', () => {
    const tree = treeOf(scripts(['a', 'true\n']));
    expect(fileOf(tree, UNIT)).toMatch(
      /^ExecStartPre=\/usr\/local\/lib\/distro-forge\/wait-for-network$/m,
    );
    expect(isExecutablePath(WAIT)).toBe(true);
    expect(tree.has(WAIT)).toBe(true);
  });

  it('stops waiting at once when there is a default route and a name server', () => {
    const run = runWithFakeCommands(
      fileOf(treeOf(scripts(['a', 'true\n'])), WAIT),
      [ROUTE, 'sleep'],
      {
        args: ['resolv.conf'],
        files: { 'resolv.conf': { content: 'nameserver 10.0.2.3\n' } },
      },
    );
    expect(run.calls.filter((call) => call.command === 'sleep')).toEqual([]);
  });

  it('keeps waiting while DHCP has not yet given a name server, even with a route', () => {
    const run = runWithFakeCommands(fileOf(treeOf(scripts(['a', 'true\n'])), WAIT), [ROUTE], {
      args: ['resolv.conf', '5'],
      files: {
        'resolv.conf': { content: '' },
        '.fake-bin/sleep': {
          content:
            '#!/bin/sh\necho sleep >> slept.log\n[ -s slept.log ] && [ "$(wc -l < slept.log)" -ge 2 ] && echo "nameserver 10.0.2.3" > resolv.conf\nexit 0\n',
          executable: true,
        },
      },
    });
    expect(readFileSync(join(run.dir, 'slept.log'), 'utf8')).toBe('sleep\nsleep\n');
    expect(run.stderr).toBe('');
  });

  it('gives up after its time limit and lets the scripts run anyway, saying so in the journal', () => {
    const run = runWithFakeCommands(
      fileOf(treeOf(scripts(['a', 'true\n'])), WAIT),
      [{ name: 'ip', stdout: '' }, 'sleep'],
      {
        args: ['resolv.conf', '3'],
        files: { 'resolv.conf': { content: '' } },
      },
    );
    expect(run.status).toBe(0);
    expect(run.calls.filter((call) => call.command === 'sleep')).toHaveLength(3);
    expect(run.stderr).toMatch(/no network/);
  });

  it('checks nothing at build time for scripts run by /bin/sh', () => {
    expect(
      treeOf(scripts(['plain', 'echo hi\n'], ['sh', '#!/bin/sh\necho hi\n'])).has(CHECK_HOOK),
    ).toBe(false);
    expect(treeOf().has(CHECK_HOOK)).toBe(false);
  });

  it('stops the build, naming the script, when the image lacks the interpreter of its #! line', () => {
    const tree = treeOf(
      scripts(['plain', 'echo hi\n'], ['report', '#!/usr/bin/python3 -u\nprint(1)\n']),
    );
    expect(isExecutablePath(CHECK_HOOK)).toBe(true);
    const missing = runWithFakeCommands(fileOf(tree, CHECK_HOOK), [], {
      args: ['root'],
      files: { 'root/.keep': { content: '' } },
      allowFailure: true,
    });
    expect(missing.status).not.toBe(0);
    expect(missing.stdout).toContain(
      'E: The first-boot script "report" needs /usr/bin/python3, which is not in the image. Add the package that provides it.',
    );
    expect(missing.stdout).not.toContain('"plain"');
    const present = runWithFakeCommands(fileOf(tree, CHECK_HOOK), [], {
      args: ['root'],
      files: { 'root/usr/bin/python3': { content: '', executable: true } },
    });
    expect(present.status).toBe(0);
  });

  it('looks up the command an env #! line names, skipping its options', () => {
    const tree = treeOf(
      scripts(
        ['a', '#!/usr/bin/env python3\nprint(1)\n'],
        ['b', '#!/usr/bin/env -S perl -w\nprint 1;\n'],
      ),
    );
    const missing = runWithFakeCommands(fileOf(tree, CHECK_HOOK), [], {
      args: ['root'],
      files: { 'root/usr/sbin/python3': { content: '' } },
      allowFailure: true,
    });
    expect(missing.status).not.toBe(0);
    expect(missing.stdout).toContain(
      'E: The first-boot script "a" needs python3, which is not in the image.',
    );
    expect(missing.stdout).toContain(
      'E: The first-boot script "b" needs perl, which is not in the image.',
    );
    const present = runWithFakeCommands(fileOf(tree, CHECK_HOOK), [], {
      args: ['root'],
      files: {
        'root/usr/bin/python3': { content: '', executable: true },
        'root/usr/local/bin/perl': { content: '', executable: true },
      },
    });
    expect(present.status).toBe(0);
  });

  it('checks the interpreters after the packages to remove are gone', () => {
    const tree = treeOf(scripts(['a', '#!/usr/bin/env python3\n']));
    const hooks = [...tree.keys()].filter((path) => path.startsWith('config/hooks/live/'));
    expect(hooks.indexOf(CHECK_HOOK)).toBeGreaterThan(-1);
    expect(CHECK_HOOK > 'config/hooks/live/9000-remove-packages.chroot').toBe(true);
  });

  it('adds no first-boot machinery when there are no scripts', () => {
    const tree = treeOf();
    expect(scriptPaths(tree)).toEqual([]);
    expect(tree.has(RUNNER)).toBe(false);
    expect(tree.has(UNIT)).toBe(false);
  });
});
