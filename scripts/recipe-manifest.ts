import { createHash } from 'node:crypto';

interface Translated {
  en: string;
  es: string;
}

export interface CatalogEntry {
  id: string;
  title: Translated;
  summary: Translated;
}

export interface TestedRecipe {
  sha256: string;
  version: string;
  source: string;
  testedOn: string;
  isoBytes: number;
}

export interface Manifest {
  recipes: Record<string, TestedRecipe>;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function withoutResult(manifest: Manifest, id: string): Manifest {
  return {
    recipes: Object.fromEntries(Object.entries(manifest.recipes).filter(([key]) => key !== id)),
  };
}

export function withResult(manifest: Manifest, id: string, result: TestedRecipe): Manifest {
  const entries = Object.entries({ ...manifest.recipes, [id]: result });
  return { recipes: Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1))) };
}

export function manifestProblems(manifest: Manifest, files: Record<string, string>): string[] {
  return Object.entries(manifest.recipes).flatMap(([id, result]) => {
    const text = files[id];
    if (text === undefined) return [`${id} has a result but no recipe`];
    return sha256(text) === result.sha256 ? [] : [`${id} changed after its boot test`];
  });
}
