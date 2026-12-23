import { describe, expect, it } from 'vitest';
import {
  type Manifest,
  manifestProblems,
  sha256,
  withoutResult,
  withResult,
} from '../recipe-manifest.ts';

const entry = {
  sha256: sha256('a'),
  version: '0.3.0',
  source: 'f00',
  testedOn: '2026-12-23',
  isoBytes: 1,
};
const manifest: Manifest = { recipes: { one: entry } };

describe('manifestProblems', () => {
  it('accepts a result whose recipe has not changed', () => {
    expect(manifestProblems(manifest, { one: 'a' })).toEqual([]);
  });

  it('reports a recipe edited after its boot test', () => {
    expect(manifestProblems(manifest, { one: 'b' })).toEqual(['one changed after its boot test']);
  });

  it('reports a result without a recipe', () => {
    expect(manifestProblems(manifest, {})).toEqual(['one has a result but no recipe']);
  });
});

describe('results', () => {
  it('adds a result in the order of the ids', () => {
    expect(Object.keys(withResult({ recipes: { b: entry } }, 'a', entry).recipes)).toEqual([
      'a',
      'b',
    ]);
  });

  it('removes a result without touching the manifest it was given', () => {
    expect(withoutResult(manifest, 'one')).toEqual({ recipes: {} });
    expect(manifest.recipes.one).toEqual(entry);
  });
});
