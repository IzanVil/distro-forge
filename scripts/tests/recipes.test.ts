import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRecipe, serializeRecipe } from '../../packages/core/dist/index.js';
import { validateScripts } from '../../packages/server/dist/index.js';
import { type CatalogEntry, type Manifest, manifestProblems } from '../recipe-manifest.ts';

const folder = resolve(import.meta.dirname, '../../recipes');
const read = (file: string): string => readFileSync(join(folder, file), 'utf8');
const catalog = JSON.parse(read('catalog.json')) as CatalogEntry[];
const manifest = JSON.parse(read('manifest.json')) as Manifest;
const ids = readdirSync(folder)
  .filter((file) => !['catalog.json', 'manifest.json'].includes(file))
  .map((file) => file.replace(/\.json$/, ''))
  .sort();

it('the catalog lists every recipe once', () => {
  expect(catalog.map((entry) => entry.id).sort()).toEqual(ids);
});

it('every tested recipe is the one that was tested', () => {
  const files = Object.fromEntries(ids.map((id) => [id, read(`${id}.json`)]));
  expect(manifestProblems(manifest, files)).toEqual([]);
});

describe.each(catalog)('$id', (entry) => {
  it('has a title and a summary in both languages', () => {
    const texts = [entry.title.en, entry.title.es, entry.summary.en, entry.summary.es];
    expect(entry.id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(texts.filter((text) => text.trim() === '')).toEqual([]);
  });

  it('is written exactly as Distro Forge exports it, with scripts that pass ShellCheck', async () => {
    const text = read(`${entry.id}.json`);
    const result = parseRecipe(text);
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.dropped).toEqual([]);
    expect(serializeRecipe(result.blueprint)).toBe(text);
    expect(await validateScripts(result.blueprint)).toEqual([]);
  });
});
