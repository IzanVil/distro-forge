import { BLUEPRINT_VERSION, type Blueprint, BlueprintSchema, parseBlueprint } from './blueprint.js';
import type { FieldError } from './field-errors.js';
import { nameSlug } from './slug.js';

export const RECIPE_MAX_BYTES = 1_048_576;

export type RecipeResult =
  | { ok: true; blueprint: Blueprint; dropped: string[] }
  | { ok: false; reason: 'tooLarge' | 'notJson' | 'notABlueprint' | 'unsupportedVersion' }
  | { ok: false; reason: 'newerVersion'; version: number }
  | { ok: false; reason: 'invalid'; errors: FieldError[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function droppedKeys(input: unknown, kept: unknown, path: string): string[] {
  if (Array.isArray(input)) {
    const keptItems = Array.isArray(kept) ? kept : [];
    return input.flatMap((item, index) => droppedKeys(item, keptItems[index], `${path}[${index}]`));
  }
  if (!isRecord(input)) return [];
  const keptRecord = isRecord(kept) ? kept : {};
  return Object.keys(input).flatMap((key) => {
    const child = path === '' ? key : `${path}.${key}`;
    return Object.hasOwn(keptRecord, key)
      ? droppedKeys(input[key], keptRecord[key], child)
      : [child];
  });
}

export function serializeRecipe(blueprint: Blueprint): string {
  const checked = BlueprintSchema.safeParse(blueprint);
  return `${JSON.stringify(checked.success ? checked.data : blueprint, null, 2)}\n`;
}

export function parseRecipe(text: string): RecipeResult {
  if (new TextEncoder().encode(text).length > RECIPE_MAX_BYTES) {
    return { ok: false, reason: 'tooLarge' };
  }
  let input: unknown;
  try {
    input = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, reason: 'notJson' };
  }
  if (!isRecord(input)) return { ok: false, reason: 'notABlueprint' };
  const version = input.version;
  if (typeof version === 'number' && Number.isInteger(version) && version > BLUEPRINT_VERSION) {
    return { ok: false, reason: 'newerVersion', version };
  }
  if (version !== BLUEPRINT_VERSION) return { ok: false, reason: 'unsupportedVersion' };
  const parsed = parseBlueprint(input);
  if (!parsed.ok) return { ok: false, reason: 'invalid', errors: parsed.errors };
  return {
    ok: true,
    blueprint: parsed.value,
    dropped: droppedKeys(input, parsed.value, '').sort(),
  };
}

export function recipeFileName(name: string): string {
  const slug = nameSlug(name);
  return `distro-forge-${slug === '' ? 'distro' : slug}.json`;
}

export function sameDesign(a: Blueprint, b: Blueprint): boolean {
  return serializeRecipe(a) === serializeRecipe(b);
}
