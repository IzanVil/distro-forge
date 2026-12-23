import {
  type Blueprint,
  parseRecipe,
  RECIPE_MAX_BYTES,
  type RecipeResult,
  recipeFileName,
  serializeRecipe,
} from '@distro-forge/core';

const REVOKE_DELAY_MS = 1000;

export function saveRecipe(blueprint: Blueprint): void {
  const blob = new Blob([serializeRecipe(blueprint)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = recipeFileName(blueprint.name);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

export type ReadResult = RecipeResult | { ok: false; reason: 'oneFile' | 'unreadable' };

export async function readRecipeFiles(files: ArrayLike<File>): Promise<ReadResult> {
  const [file] = Array.from(files);
  if (files.length !== 1 || file === undefined) return { ok: false, reason: 'oneFile' };
  if (file.size > RECIPE_MAX_BYTES) return { ok: false, reason: 'tooLarge' };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  return parseRecipe(text);
}
