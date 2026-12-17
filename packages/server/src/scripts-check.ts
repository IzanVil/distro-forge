import { type Blueprint, type FieldError, fieldError, normalizeScript } from '@distro-forge/core';
import { execa } from 'execa';

interface ShellcheckComment {
  line: number;
  level: string;
  code: number;
  message: string;
}

const UNSUPPORTED_SHELL = 1071;
const ARGS = ['--format=json1', '--severity=error', '--norc', '-'];

function addedShebang(content: string): boolean {
  return !content.replace(/^﻿/, '').startsWith('#!');
}

async function shellcheck(bin: string, script: string): Promise<ShellcheckComment[]> {
  const result = await execa(bin, ARGS, { input: script, reject: false });
  if (result.exitCode === undefined) {
    throw new Error(`shellcheck is not available (${bin}): ${result.shortMessage}`);
  }
  if (result.exitCode !== 0 && result.exitCode !== 1) {
    throw new Error(
      `shellcheck failed with exit code ${result.exitCode}: ${result.stderr || result.shortMessage}`,
    );
  }
  try {
    return (JSON.parse(result.stdout) as { comments: ShellcheckComment[] }).comments;
  } catch {
    throw new Error(`shellcheck printed output that is not JSON: ${result.stdout.slice(0, 200)}`);
  }
}

export async function validateScripts(
  bp: Blueprint,
  shellcheckBin = 'shellcheck',
): Promise<FieldError[]> {
  const errors: FieldError[] = [];
  for (const [index, script] of bp.firstBoot.scripts.entries()) {
    const offset = addedShebang(script.content) ? 1 : 0;
    const comments = await shellcheck(shellcheckBin, normalizeScript(script.content));
    for (const comment of comments) {
      if (comment.level !== 'error' || comment.code === UNSUPPORTED_SHELL) continue;
      errors.push(
        fieldError(`firstBoot.scripts[${index}].content`, 'scriptCheck', {
          line: String(Math.max(1, comment.line - offset)),
          message: comment.message,
          check: String(comment.code),
        }),
      );
    }
  }
  return errors;
}
