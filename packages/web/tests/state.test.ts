import { type Blueprint, defaultBlueprint, type FieldError, fieldError } from '@distro-forge/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode, useLayoutEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { i18n } from '../src/i18n';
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
    expect(result.current.blueprint.system).toEqual({
      ...defaultBlueprint().system,
      hostname: 'box',
    });
    expect(result.current.blueprint.desktop).toEqual(defaultBlueprint().desktop);
  });

  it('replaces arrays instead of merging them', () => {
    const { result } = setup();
    act(() => result.current.set({ packages: { add: ['htop', 'git'] } }));
    act(() => result.current.set({ packages: { add: ['git'] } }));
    expect(result.current.blueprint.packages).toEqual({ add: ['git'], remove: [] });
  });

  it('replaces the whole design and keeps it as the draft', () => {
    const { result } = setup();
    const imported: Blueprint = { ...defaultBlueprint(), name: 'Imported' };
    act(() => result.current.replace(imported));
    expect(result.current.blueprint).toEqual(imported);
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}').name).toBe('Imported');
  });

  it('validates the design it was given', async () => {
    const validate = vi.fn<Validate>(async () => []);
    const { result } = setup(validate);
    const imported: Blueprint = { ...defaultBlueprint(), name: 'Imported' };
    act(() => result.current.replace(imported));
    await waitFor(() => expect(validate).toHaveBeenLastCalledWith(imported));
  });

  it('saves the draft to localStorage and restores it in a new session', () => {
    const first = setup();
    act(() => first.result.current.set({ name: 'My distro' }));
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}').name).toBe('My distro');
    first.unmount();

    const second = setup();
    expect(second.result.current.blueprint.name).toBe('My distro');
  });

  it('takes a change from another tab without writing it back over a newer one', () => {
    const { result } = setup();
    const typed = (name: string) => JSON.stringify({ ...defaultBlueprint(), name });
    localStorage.setItem(DRAFT_KEY, typed('Ba'));
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: DRAFT_KEY, newValue: typed('B') }));
    });
    expect(result.current.blueprint.name).toBe('B');
    expect(localStorage.getItem(DRAFT_KEY)).toBe(typed('Ba'));
    act(() => result.current.set({ system: { hostname: 'here' } }));
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}').system.hostname).toBe('here');
  });

  it('writes back none of the changes that reach it faster than it can show them', () => {
    const typed = (name: string) => JSON.stringify({ ...defaultBlueprint(), name });
    const receive = (name: string) =>
      window.dispatchEvent(new StorageEvent('storage', { key: DRAFT_KEY, newValue: typed(name) }));
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(BlueprintProvider, { validate: async () => [], validateDelayMs: 5 }, children);
    const { result } = renderHook(
      () => {
        const state = useBlueprint();
        const { name } = state.blueprint;
        useLayoutEffect(() => {
          if (name === 'B') receive('Ba');
        }, [name]);
        return state;
      },
      { wrapper },
    );
    localStorage.setItem(DRAFT_KEY, typed('Ban'));
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    try {
      act(() => {
        receive('B');
      });
      expect(result.current.blueprint.name).toBe('Ba');
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
    }
  });

  it('does not write a saved draft back when it opens', () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...defaultBlueprint(), name: 'Saved' }));
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    try {
      expect(setup().result.current.blueprint.name).toBe('Saved');
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
    }
  });

  it('says the draft is kept while the browser stores it', () => {
    const { result } = setup();
    act(() => result.current.set({ name: 'Kept' }));
    expect(result.current.draftKept).toBe(true);
  });

  it('says the draft is not kept when the browser refuses to store it', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    try {
      const { result } = setup();
      act(() => result.current.set({ name: 'Lost on reload' }));
      expect(result.current.draftKept).toBe(false);
    } finally {
      setItem.mockRestore();
    }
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
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ ...defaultBlueprint(), version: 99, name: 'Future' }),
    );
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
  it('shows each error in the current language and follows a language change', async () => {
    const { result } = setup(async () => []);
    await waitFor(() => expect(result.current.validation).toBe('valid'));
    act(() =>
      result.current.showErrors([
        fieldError('system.hostname', 'hostname'),
        fieldError('packages.add[0]', 'packageUnknown', {
          name: 'htopp',
          release: 'trixie',
          areas: 'main',
        }),
      ]),
    );
    expect(result.current.errors).toEqual({
      'system.hostname':
        'Use lowercase letters, digits and hyphens, dot-separated, up to 63 characters',
      'packages.add[0]': 'Package "htopp" does not exist in Debian trixie (main)',
    });
    await act(() => i18n.changeLanguage('es'));
    expect(result.current.errors).toEqual({
      'system.hostname':
        'Usa minúsculas, dígitos y guiones, separados por puntos, hasta 63 caracteres',
      'packages.add[0]': 'El paquete "htopp" no existe en Debian trixie (main)',
    });
    await act(() => i18n.changeLanguage('en'));
  });

  it('shows the message of an error whose code this interface does not know', async () => {
    const { result } = setup(async () => []);
    await waitFor(() => expect(result.current.validation).toBe('valid'));
    act(() =>
      result.current.showErrors([
        { path: 'name', code: 'future' as FieldError['code'], message: 'A newer server said no' },
      ]),
    );
    expect(result.current.errors).toEqual({ name: 'A newer server said no' });
  });

  it('validates the current blueprint and exposes errors by field path', async () => {
    const validate = vi.fn<Validate>(async (bp) =>
      bp.system.hostname === 'Bad Host'
        ? [{ path: 'system.hostname', code: 'invalid', message: 'Use lowercase letters' }]
        : [],
    );
    const { result } = setup(validate);
    await waitFor(() => expect(result.current.validation).toBe('valid'));

    act(() => result.current.set({ system: { hostname: 'Bad Host' } }));
    await waitFor(() =>
      expect(result.current.errors).toEqual({ 'system.hostname': 'This value is not valid' }),
    );
    expect(result.current.validation).toBe('invalid');
    expect(validate).toHaveBeenLastCalledWith(
      expect.objectContaining({ system: expect.objectContaining({ hostname: 'Bad Host' }) }),
    );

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
    await act(async () => pending[0]?.([fieldError('name', 'nameRequired')]));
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
      fieldError('firstBoot.scripts[0].content', 'scriptCheck', {
        line: '2',
        message: "Couldn't find 'done'",
        check: '1061',
      }),
      fieldError('firstBoot.scripts[0].content', 'scriptCheck', {
        line: '1',
        message: 'Unterminated loop',
        check: '1073',
      }),
    ]);
    await waitFor(() => expect(result.current.validation).toBe('invalid'));
    expect(result.current.errors['firstBoot.scripts[0].content']).toBe(
      "Line 2: Couldn't find 'done' (SC1061)\nLine 1: Unterminated loop (SC1073)",
    );
  });

  it('shows errors handed to it, for example by a rejected build', () => {
    const { result } = setup(() => new Promise(() => {}));
    act(() =>
      result.current.showErrors([
        fieldError('packages.add[0]', 'packageUnknown', {
          name: 'htopp',
          release: 'trixie',
          areas: 'main',
        }),
      ]),
    );
    expect(result.current.errors).toEqual({
      'packages.add[0]': 'Package "htopp" does not exist in Debian trixie (main)',
    });
    expect(result.current.validation).toBe('invalid');
  });
});
