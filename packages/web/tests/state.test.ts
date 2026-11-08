import { defaultBlueprint, type Blueprint, type FieldError } from '@distro-forge/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BlueprintProvider, DRAFT_KEY, useBlueprint } from '../src/state';

type Validate = (bp: Blueprint) => Promise<FieldError[]>;

function setup(validate: Validate = async () => []) {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(BlueprintProvider, { validate, validateDelayMs: 5 }, children);
  return renderHook(() => useBlueprint(), { wrapper });
}

describe('useBlueprint', () => {
  it('starts from the default blueprint when there is no draft', () => {
    const { result } = setup();
    expect(result.current.blueprint).toEqual(defaultBlueprint());
  });

  it('deep-merges a nested patch and leaves the rest untouched', () => {
    const { result } = setup();
    act(() => result.current.set({ system: { hostname: 'box' } }));
    expect(result.current.blueprint.system).toEqual({ ...defaultBlueprint().system, hostname: 'box' });
    expect(result.current.blueprint.desktop).toEqual(defaultBlueprint().desktop);
  });

  it('replaces arrays instead of merging them', () => {
    const { result } = setup();
    act(() => result.current.set({ packages: { add: ['htop', 'git'] } }));
    act(() => result.current.set({ packages: { add: ['git'] } }));
    expect(result.current.blueprint.packages).toEqual({ add: ['git'], remove: [] });
  });

  it('saves the draft to localStorage and restores it in a new session', () => {
    const first = setup();
    act(() => first.result.current.set({ name: 'My distro' }));
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}').name).toBe('My distro');
    first.unmount();

    const second = setup();
    expect(second.result.current.blueprint.name).toBe('My distro');
  });

  it('fills blocks missing from a saved draft with the defaults', () => {
    const { appearance: _dropped, ...partial } = { ...defaultBlueprint(), name: 'Old draft' };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(partial));
    const { result } = setup();
    expect(result.current.blueprint.name).toBe('Old draft');
    expect(result.current.blueprint.appearance).toEqual(defaultBlueprint().appearance);
  });

  it('ignores a corrupted draft or one from another blueprint version', () => {
    localStorage.setItem(DRAFT_KEY, '{not json');
    expect(setup().result.current.blueprint).toEqual(defaultBlueprint());
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...defaultBlueprint(), version: 99, name: 'Future' }));
    expect(setup().result.current.blueprint).toEqual(defaultBlueprint());
  });

  it('keeps working when the browser storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const { result } = setup();
    expect(result.current.blueprint).toEqual(defaultBlueprint());
    act(() => result.current.set({ name: 'Still works' }));
    expect(result.current.blueprint.name).toBe('Still works');
  });

  it('reset goes back to the default blueprint', () => {
    const { result } = setup();
    act(() => result.current.set({ name: 'Changed', packages: { add: ['htop'] } }));
    act(() => result.current.reset());
    expect(result.current.blueprint).toEqual(defaultBlueprint());
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}').name).toBe(defaultBlueprint().name);
  });
});

describe('validation errors', () => {
  it('validates the current blueprint and exposes errors by field path', async () => {
    const validate = vi.fn<Validate>(async (bp) =>
      bp.system.hostname === 'Bad Host' ? [{ path: 'system.hostname', message: 'Use lowercase letters' }] : [],
    );
    const { result } = setup(validate);
    await waitFor(() => expect(result.current.validation).toBe('valid'));

    act(() => result.current.set({ system: { hostname: 'Bad Host' } }));
    await waitFor(() => expect(result.current.errors).toEqual({ 'system.hostname': 'Use lowercase letters' }));
    expect(result.current.validation).toBe('invalid');
    expect(validate).toHaveBeenLastCalledWith(expect.objectContaining({ system: expect.objectContaining({ hostname: 'Bad Host' }) }));

    act(() => result.current.set({ system: { hostname: 'good' } }));
    await waitFor(() => expect(result.current.errors).toEqual({}));
    expect(result.current.validation).toBe('valid');
  });

  it('ignores an answer that arrives after a newer one', async () => {
    const pending: ((errors: FieldError[]) => void)[] = [];
    const validate = vi.fn<Validate>(() => new Promise((resolve) => pending.push(resolve)));
    const { result } = setup(validate);
    await waitFor(() => expect(pending).toHaveLength(1));

    act(() => result.current.set({ name: 'Newer' }));
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => pending[1]?.([]));
    await act(async () => pending[0]?.([{ path: 'name', message: 'stale' }]));
    expect(result.current.errors).toEqual({});
    expect(result.current.validation).toBe('valid');
  });

  it('reports the check as unavailable when the server cannot validate', async () => {
    const { result } = setup(async () => {
      throw new Error('offline');
    });
    await waitFor(() => expect(result.current.validation).toBe('unavailable'));
  });

  it('keeps every message when several errors point at the same field', async () => {
    const { result } = setup(async () => [
      { path: 'firstBoot.scripts[0].content', message: 'Line 2: Couldn\'t find \'done\' (SC1061)' },
      { path: 'firstBoot.scripts[0].content', message: 'Line 1: Unterminated loop (SC1073)' },
    ]);
    await waitFor(() => expect(result.current.validation).toBe('invalid'));
    expect(result.current.errors['firstBoot.scripts[0].content']).toBe(
      "Line 2: Couldn't find 'done' (SC1061)\nLine 1: Unterminated loop (SC1073)",
    );
  });

  it('shows errors handed to it, for example by a rejected build', () => {
    const { result } = setup(() => new Promise(() => {}));
    act(() => result.current.showErrors([{ path: 'packages.add[0]', message: 'Package "htopp" does not exist' }]));
    expect(result.current.errors).toEqual({ 'packages.add[0]': 'Package "htopp" does not exist' });
    expect(result.current.validation).toBe('invalid');
  });
});
