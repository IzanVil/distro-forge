import { describe, expect, it } from 'vitest';
import {
  type Git,
  type Manifest,
  manifestProblems,
  sha256,
  sourceProblems,
  sourceTree,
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

function fakeGit(answers: Record<string, string>): Git {
  return (args) => {
    const stdout = answers[args.join(' ')];
    return stdout === undefined ? { status: 128, stdout: '' } : { status: 0, stdout };
  };
}

const STATUS = 'status --porcelain -- packages pnpm-lock.yaml';

describe('sourceTree', () => {
  it('is the Git tree of packages/ at HEAD', () => {
    const git = fakeGit({ [STATUS]: '', 'rev-parse --verify HEAD:packages': 'f00\n' });
    expect(sourceTree(git)).toEqual({ tree: 'f00' });
  });

  it('refuses uncommitted changes, which no commit could name', () => {
    const git = fakeGit({
      [STATUS]: ' M packages/core/src/index.ts\n',
      'rev-parse --verify HEAD:packages': 'f00\n',
    });
    expect(sourceTree(git)).toEqual({
      problem: 'packages/ or pnpm-lock.yaml have uncommitted changes',
    });
  });

  it('refuses when Git cannot answer', () => {
    expect(sourceTree(fakeGit({}))).toEqual({ problem: 'Git could not read the source tree' });
  });
});

describe('sourceProblems', () => {
  it('compares with the tag of the version once it exists', () => {
    const git = fakeGit({
      'rev-parse --verify v0.3.0:packages': 'f00\n',
      'rev-parse --verify HEAD:packages': 'later\n',
    });
    expect(sourceProblems(manifest, git)).toEqual([]);
  });

  it('compares with HEAD before the tag exists', () => {
    const problem = ['one was tested with other code than 0.3.0'];
    const head = (tree: string) => fakeGit({ 'rev-parse --verify HEAD:packages': tree });
    expect(sourceProblems(manifest, head('f00\n'))).toEqual([]);
    expect(sourceProblems(manifest, head('other\n'))).toEqual(problem);
  });
});
