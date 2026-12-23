import { defaultBlueprint, recipeFileName, serializeRecipe } from '@distro-forge/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveRecipe } from '../src/recipe-files';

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
