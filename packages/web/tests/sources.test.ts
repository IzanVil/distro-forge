import { existsSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

describe('sources', () => {
  it('has no JavaScript file next to a TypeScript module, since Vite would load it instead', () => {
    const shadowing = ['src', 'tests', 'capture']
      .flatMap((dir) => files(join(ROOT, dir)))
      .filter((path) => path.endsWith('.js'))
      .filter((path) => ['.ts', '.tsx'].some((ext) => existsSync(path.replace(/\.js$/, ext))))
      .map((path) => path.slice(ROOT.length + sep.length));
    expect(shadowing).toEqual([]);
  });
});
