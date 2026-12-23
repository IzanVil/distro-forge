import { type Blueprint, recipeFileName, serializeRecipe } from '@distro-forge/core';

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
