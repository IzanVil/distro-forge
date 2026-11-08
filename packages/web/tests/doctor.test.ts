import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHECK_IDS, FIX_COMMANDS } from '../src/doctor';

const serverDoctor = readFileSync(resolve(process.cwd(), '../server/src/doctor.ts'), 'utf8');

describe('doctor fixes', () => {
  it('covers every check the server runs', () => {
    const serverIds = [...serverDoctor.matchAll(/check\(\s*'([a-z-]+)'/g)].map((m) => m[1]);
    expect([...CHECK_IDS].sort()).toEqual([...new Set(serverIds)].sort());
  });

  it('suggests exactly the commands the server hints give', () => {
    for (const commands of Object.values(FIX_COMMANDS)) {
      for (const command of commands) expect(serverDoctor, command).toContain(command);
    }
  });
});
