import {
  defaultBlueprint,
  RECIPE_MAX_BYTES,
  recipeFileName,
  serializeRecipe,
} from '@distro-forge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRecipeFiles, saveRecipe } from '../src/recipe-files';

const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

afterEach(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
});

describe('saveRecipe', () => {
  it('saves the design as a named JSON file through a temporary link', async () => {
    vi.useFakeTimers();
    const blobs: Blob[] = [];
    const revoke = vi.fn();
    URL.createObjectURL = (blob: Blob) => {
      blobs.push(blob);
      return 'blob:recipe';
    };
    URL.revokeObjectURL = revoke;
    const clicked: { download: string; href: string; attached: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ download: this.download, href: this.href, attached: this.isConnected });
    });
    const design = { ...defaultBlueprint(), name: 'Forge Lab' };

    saveRecipe(design);

    expect(clicked).toEqual([
      { download: recipeFileName('Forge Lab'), href: 'blob:recipe', attached: true },
    ]);
    expect(blobs).toHaveLength(1);
    expect(blobs[0]?.type).toBe('application/json');
    expect(await blobs[0]?.text()).toBe(serializeRecipe(design));
    expect(document.querySelectorAll('a')).toHaveLength(0);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revoke).toHaveBeenCalledWith('blob:recipe');
  });
});

describe('readRecipeFiles', () => {
  const recipe = (name = 'recipe.json') =>
    new File([serializeRecipe(defaultBlueprint())], name, { type: 'application/json' });

  it('reads one recipe file', async () => {
    expect(await readRecipeFiles([recipe()])).toEqual({
      ok: true,
      blueprint: defaultBlueprint(),
      dropped: [],
    });
  });

  it('asks for one file when there are two or none', async () => {
    expect(await readRecipeFiles([recipe('a.json'), recipe('b.json')])).toEqual({
      ok: false,
      reason: 'oneFile',
    });
    expect(await readRecipeFiles([])).toEqual({ ok: false, reason: 'oneFile' });
  });

  it('refuses a file over 1 MiB without reading it', async () => {
    const big = recipe();
    Object.defineProperty(big, 'size', { value: RECIPE_MAX_BYTES + 1 });
    const read = vi.spyOn(big, 'text');
    expect(await readRecipeFiles([big])).toEqual({ ok: false, reason: 'tooLarge' });
    expect(read).not.toHaveBeenCalled();
  });
});
