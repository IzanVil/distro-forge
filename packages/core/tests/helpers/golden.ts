import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import type { ConfigTree } from '../../src/index.js';

const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'golden');

export function treeToSortedRecord(tree: ConfigTree): Record<string, string> {
  const paths = [...tree.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(paths.map((path) => [path, tree.get(path) ?? '']));
}

export function expectGolden(name: string, tree: ConfigTree): void {
  const file = join(GOLDEN_DIR, name);
  const actual = treeToSortedRecord(tree);
  if (process.env.UPDATE_GOLDEN === '1') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, `${JSON.stringify(actual, null, 2)}\n`);
    return;
  }
  const expected = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
  expect(actual).toEqual(expected);
}
