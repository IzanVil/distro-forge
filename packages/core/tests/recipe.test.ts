import { describe, expect, it } from 'vitest';
import {
  BLUEPRINT_VERSION,
  type Blueprint,
  defaultBlueprint,
  parseRecipe,
  RECIPE_MAX_BYTES,
  recipeFileName,
  sameDesign,
  serializeRecipe,
} from '../src/index.js';

function withScript(): Blueprint {
  const bp = structuredClone(defaultBlueprint());
  bp.firstBoot.scripts.push({ name: 'hello', content: 'echo hi\n' });
  return bp;
}

function asText(change: (draft: Record<string, unknown>) => void): string {
  const draft = JSON.parse(serializeRecipe(withScript())) as Record<string, unknown>;
  change(draft);
  return JSON.stringify(draft);
}

describe('serializeRecipe', () => {
  it('writes two-space JSON ending in a newline with the keys in schema order', () => {
    const text = serializeRecipe(defaultBlueprint());
    expect(text.endsWith('\n')).toBe(true);
    expect(text.startsWith('{\n  "version"')).toBe(true);
    expect(Object.keys(JSON.parse(text))).toEqual(Object.keys(defaultBlueprint()));
  });

  it('writes equal designs identically whatever the order of their keys', () => {
    const reversed = Object.fromEntries(Object.entries(defaultBlueprint()).reverse()) as Blueprint;
    expect(serializeRecipe(reversed)).toBe(serializeRecipe(defaultBlueprint()));
  });

  it('still writes a design that has errors, as it is', () => {
    const bp = { ...defaultBlueprint(), name: '' };
    expect(JSON.parse(serializeRecipe(bp)).name).toBe('');
  });
});

describe('parseRecipe', () => {
  it('reads what serializeRecipe wrote', () => {
    const bp = withScript();
    expect(parseRecipe(serializeRecipe(bp))).toEqual({ ok: true, blueprint: bp, dropped: [] });
  });

  it('reads a file saved by a Windows editor: byte order mark and CRLF line endings', () => {
    const text = `\uFEFF${serializeRecipe(defaultBlueprint()).replace(/\n/g, '\r\n')}`;
    expect(parseRecipe(text).ok).toBe(true);
  });

  it('refuses more than 1 MiB by its bytes, without parsing it', () => {
    expect(parseRecipe('€'.repeat(400_000))).toEqual({ ok: false, reason: 'tooLarge' });
  });

  it('accepts a recipe of exactly 1 MiB', () => {
    const text = serializeRecipe(defaultBlueprint()).padEnd(RECIPE_MAX_BYTES, ' ');
    expect(parseRecipe(text).ok).toBe(true);
  });

  it.each(['', 'nope', '{"a":'])('says %j is not JSON', (text) => {
    expect(parseRecipe(text)).toEqual({ ok: false, reason: 'notJson' });
  });

  it.each(['[]', '3', 'null', '"text"'])('says %j is not a design', (text) => {
    expect(parseRecipe(text)).toEqual({ ok: false, reason: 'notABlueprint' });
  });

  it('says a newer version was made by a newer Distro Forge', () => {
    const text = asText((draft) => {
      draft.version = BLUEPRINT_VERSION + 1;
    });
    expect(parseRecipe(text)).toEqual({ ok: false, reason: 'newerVersion', version: 2 });
  });

  it.each([undefined, 0, '1', 1.5])('does not accept the version %j', (version) => {
    const text = asText((draft) => {
      draft.version = version;
    });
    expect(parseRecipe(text)).toEqual({ ok: false, reason: 'unsupportedVersion' });
  });

  it('returns the field errors of an invalid design', () => {
    const text = asText((draft) => {
      draft.name = '';
    });
    const result = parseRecipe(text);
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'invalid') throw new Error('expected invalid');
    expect(result.errors).toContainEqual(
      expect.objectContaining({ path: 'name', code: 'nameRequired' }),
    );
  });

  it('lists the keys it dropped and leaves them out of the design', () => {
    const text = asText((draft) => {
      draft.extra = 1;
      (draft.desktop as Record<string, unknown>).flavour = 'x';
      const scripts = (draft.firstBoot as { scripts: Record<string, unknown>[] }).scripts;
      scripts[0] = { ...scripts[0], shell: 'sh' };
    });
    const result = parseRecipe(text);
    if (!result.ok) throw new Error('expected ok');
    expect(result.dropped).toEqual(['desktop.flavour', 'extra', 'firstBoot.scripts[0].shell']);
    expect(JSON.stringify(result.blueprint)).not.toMatch(/flavour|extra|shell/);
  });

  it('reports a __proto__ key as dropped and does not pollute Object.prototype', () => {
    const text = serializeRecipe(defaultBlueprint()).replace(
      '{\n',
      '{\n  "__proto__": { "polluted": true },\n',
    );
    const result = parseRecipe(text);
    if (!result.ok) throw new Error('expected ok');
    expect(result.dropped).toEqual(['__proto__']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('recipeFileName', () => {
  it.each([
    ['Forge Lab', 'distro-forge-forge-lab.json'],
    [' --Hello_World!-- ', 'distro-forge-hello-world.json'],
    ['日本語 🚀', 'distro-forge-distro.json'],
    ['', 'distro-forge-distro.json'],
  ])('names the file of %j as %j', (name, file) => {
    expect(recipeFileName(name)).toBe(file);
  });
});

describe('sameDesign', () => {
  it('is true for a design and a copy of it and false once a setting changes', () => {
    const bp = defaultBlueprint();
    const copy = structuredClone(bp);
    expect(sameDesign(bp, copy)).toBe(true);
    copy.system.hostname = 'other';
    expect(sameDesign(bp, copy)).toBe(false);
  });
});
