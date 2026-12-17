import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Blueprint, defaultBlueprint } from '@distro-forge/core';
import { execaSync } from 'execa';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateScripts } from '../src/scripts-check.js';
import { tempDir } from './helpers.js';

const FAKE_SHELLCHECK = fileURLToPath(new URL('./fixtures/fake-shellcheck.sh', import.meta.url));
const MISSING = '/nonexistent/shellcheck';

function withScripts(...contents: string[]): Blueprint {
  const bp = defaultBlueprint();
  bp.firstBoot.scripts = contents.map((content, index) => ({ name: `script-${index}`, content }));
  return bp;
}

function shellcheckLog(): string {
  const log = join(tempDir(), 'shellcheck.log');
  vi.stubEnv('FAKE_SHELLCHECK_LOG', log);
  return log;
}

function hasRealShellcheck(): boolean {
  try {
    return execaSync('shellcheck', ['--version']).exitCode === 0;
  } catch {
    return false;
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('validateScripts with a fake shellcheck', () => {
  it('returns no errors for a clean script', async () => {
    expect(await validateScripts(withScripts('#!/bin/sh\necho ok\n'), FAKE_SHELLCHECK)).toEqual([]);
  });

  it('returns one field error per shellcheck error, at the content of the failing script', async () => {
    const errors = await validateScripts(
      withScripts('#!/bin/sh\necho ok\n', '#!/bin/sh\n# BROKEN\necho "x\n'),
      FAKE_SHELLCHECK,
    );
    expect(errors).toEqual([
      {
        path: 'firstBoot.scripts[1].content',
        code: 'scriptCheck',
        message: "Line 3: Couldn't parse this double quoted string. (SC1073)",
        params: { line: '3', message: "Couldn't parse this double quoted string.", check: '1073' },
      },
      {
        path: 'firstBoot.scripts[1].content',
        code: 'scriptCheck',
        message: 'Line 4: Expected end of double quoted string. (SC1072)',
        params: { line: '4', message: 'Expected end of double quoted string.', check: '1072' },
      },
    ]);
  });

  it('reports line numbers of the script as written when a shebang had to be added', async () => {
    const errors = await validateScripts(withScripts('# BROKEN\necho "x\n'), FAKE_SHELLCHECK);
    expect(errors.map((error) => error.message)).toEqual([
      "Line 2: Couldn't parse this double quoted string. (SC1073)",
      'Line 3: Expected end of double quoted string. (SC1072)',
    ]);
  });

  it('checks the normalized script: LF endings and a shebang, read from stdin with error severity only', async () => {
    const log = shellcheckLog();
    await validateScripts(withScripts('echo one\r\necho two\r\n'), FAKE_SHELLCHECK);
    const logged = readFileSync(log, 'utf8');
    expect(logged).toContain('ARGS --format=json1 --severity=error --norc -\n');
    expect(logged).toContain('#!/bin/sh\necho one\necho two\n');
    expect(logged).not.toContain('\r');
  });

  it('ignores findings below error level', async () => {
    expect(
      await validateScripts(withScripts('#!/bin/sh\n# WARNING\necho $foo\n'), FAKE_SHELLCHECK),
    ).toEqual([]);
  });

  it('leaves scripts in languages shellcheck does not support unchecked', async () => {
    expect(
      await validateScripts(withScripts('#!/usr/bin/env python3\nprint(1)\n'), FAKE_SHELLCHECK),
    ).toEqual([]);
  });

  it('does not need shellcheck when there are no scripts', async () => {
    expect(await validateScripts(defaultBlueprint(), MISSING)).toEqual([]);
  });

  it('fails when shellcheck is not installed', async () => {
    await expect(validateScripts(withScripts('#!/bin/sh\necho ok\n'), MISSING)).rejects.toThrow(
      /shellcheck is not available/i,
    );
  });

  it('fails when shellcheck itself crashes', async () => {
    await expect(
      validateScripts(withScripts('#!/bin/sh\n# CRASH\n'), FAKE_SHELLCHECK),
    ).rejects.toThrow(/internal error/);
  });
});

describe.skipIf(!hasRealShellcheck())('validateScripts with the real shellcheck', () => {
  it('blocks a script with a syntax error', async () => {
    const errors = await validateScripts(
      withScripts('#!/bin/sh\nfor f in *; do\n  echo "$f"\n'),
      'shellcheck',
    );
    expect(errors.length).toBeGreaterThan(0);
    expect(new Set(errors.map((error) => error.path))).toEqual(
      new Set(['firstBoot.scripts[0].content']),
    );
    expect(errors.map((error) => error.message).join('\n')).toMatch(/done/);
  });

  it('accepts a clean script, warnings included, and a CRLF script without a shebang', async () => {
    const errors = await validateScripts(
      withScripts('#!/bin/sh\necho $UNSET_VARIABLE\n', 'apt-get update\r\necho ready\r\n'),
      'shellcheck',
    );
    expect(errors).toEqual([]);
  });
});
