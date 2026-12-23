import {
  type Blueprint,
  defaultBlueprint,
  RECIPE_MAX_BYTES,
  serializeRecipe,
} from '@distro-forge/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ImportRecipe } from '../src/components/ImportRecipe';
import { i18n } from '../src/i18n';
import { BlueprintProvider, DRAFT_KEY, useBlueprint } from '../src/state';

const t = i18n.getFixedT('en');

function Probe() {
  const { blueprint } = useBlueprint();
  return createElement('output', { 'aria-label': 'current name' }, blueprint.name);
}

function setup(draftName?: string) {
  if (draftName !== undefined) {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...defaultBlueprint(), name: draftName }));
  }
  const view = render(
    createElement(
      BlueprintProvider,
      { validate: async () => [], validateDelayMs: 5 },
      createElement(ImportRecipe),
      createElement(Probe),
    ),
  );
  const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
  return { ...view, input };
}

const design = (change: (bp: Blueprint) => void = () => undefined): Blueprint => {
  const bp = structuredClone(defaultBlueprint());
  bp.name = 'Forge Lab';
  change(bp);
  return bp;
};

const file = (content: string, name = 'recipe.json') =>
  new File([content], name, { type: 'application/json' });

const choose = (input: HTMLInputElement, ...files: File[]) =>
  fireEvent.change(input, { target: { files } });

const currentName = () => screen.getByLabelText('current name').textContent;

describe('ImportRecipe', () => {
  it('loads a recipe at once when the draft is still the default design', async () => {
    const { input } = setup();
    choose(input, file(serializeRecipe(design())));
    expect(await screen.findByText(t('recipe.import.loaded', { name: 'Forge Lab' }))).toBeTruthy();
    expect(currentName()).toBe('Forge Lab');
  });

  it('asks before replacing a design that was changed, and replaces it when told to', async () => {
    const { input } = setup('Mine');
    choose(input, file(serializeRecipe(design())));
    expect(await screen.findByText(t('recipe.import.replace', { name: 'Forge Lab' }))).toBeTruthy();
    expect(currentName()).toBe('Mine');
    fireEvent.click(screen.getByRole('button', { name: t('recipe.import.replaceYes') }));
    expect(await screen.findByText(t('recipe.import.loaded', { name: 'Forge Lab' }))).toBeTruthy();
    expect(currentName()).toBe('Forge Lab');
  });

  it('keeps the draft when the replacement is declined', async () => {
    const { input } = setup('Mine');
    choose(input, file(serializeRecipe(design())));
    await screen.findByText(t('recipe.import.replace', { name: 'Forge Lab' }));
    fireEvent.click(screen.getByRole('button', { name: t('recipe.import.replaceNo') }));
    expect(screen.queryByText(t('recipe.import.replace', { name: 'Forge Lab' }))).toBeNull();
    expect(currentName()).toBe('Mine');
  });

  it('loads nothing from an invalid recipe and lists its errors in the wizard wording', async () => {
    const { input } = setup();
    choose(input, file(JSON.stringify({ ...design(), name: '' })));
    expect(await screen.findByText(t('recipe.import.errors.invalid'))).toBeTruthy();
    expect(screen.getByText(t('fieldErrors.nameRequired'))).toBeTruthy();
    expect(currentName()).toBe(defaultBlueprint().name);
  });

  it.each([
    ['notJson', 'nope'],
    ['notABlueprint', '[]'],
    ['unsupportedVersion', JSON.stringify({ ...design(), version: 0 })],
    ['newerVersion', JSON.stringify({ ...design(), version: 2 })],
  ] as const)('says why a file that is %s cannot be loaded', async (reason, text) => {
    const { input } = setup();
    choose(input, file(text));
    expect(
      await screen.findByText(t(`recipe.import.errors.${reason}`, { version: 2 })),
    ).toBeTruthy();
    expect(currentName()).toBe(defaultBlueprint().name);
  });

  it('refuses a file over 1 MiB', async () => {
    const { input } = setup();
    const big = file(serializeRecipe(design()));
    Object.defineProperty(big, 'size', { value: RECIPE_MAX_BYTES + 1 });
    choose(input, big);
    expect(await screen.findByText(t('recipe.import.errors.tooLarge'))).toBeTruthy();
  });

  it('announces first-boot scripts and offers to open the Scripts step', async () => {
    const { input } = setup();
    choose(
      input,
      file(
        serializeRecipe(
          design((bp) => {
            bp.firstBoot.scripts.push(
              { name: 'first', content: 'echo 1\n' },
              { name: 'second', content: 'echo 2\n' },
            );
          }),
        ),
      ),
    );
    expect(
      await screen.findByText(t('recipe.import.scripts', { count: 2, names: 'first, second' })),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('recipe.import.openScripts') }));
    expect(window.location.hash).toBe('#/step/scripts');
  });

  it('speaks of one first-boot script in the singular', async () => {
    const { input } = setup();
    choose(
      input,
      file(
        serializeRecipe(
          design((bp) => bp.firstBoot.scripts.push({ name: 'only', content: 'echo 1\n' })),
        ),
      ),
    );
    expect(
      await screen.findByText(
        'This recipe has 1 first-boot script that runs as root on the live system: only.',
      ),
    ).toBeTruthy();
    expect(i18n.getFixedT('es')('recipe.import.scripts', { count: 1, names: 'only' })).toBe(
      'Esta receta trae 1 script de primer arranque que se ejecuta como root en el sistema live: only.',
    );
  });

  it('does not mention scripts when the recipe has none', async () => {
    const { input } = setup();
    choose(input, file(serializeRecipe(design())));
    await screen.findByText(t('recipe.import.loaded', { name: 'Forge Lab' }));
    expect(screen.queryByRole('button', { name: t('recipe.import.openScripts') })).toBeNull();
  });

  it('tells which settings it ignored', async () => {
    const { input } = setup();
    choose(input, file(JSON.stringify({ ...design(), extra: 1 })));
    expect(await screen.findByText(t('recipe.import.dropped', { keys: 'extra' }))).toBeTruthy();
  });

  it('names ten ignored settings at most, says how many more there are and shortens long names', async () => {
    const { input } = setup();
    const extra = (total: number) =>
      Object.fromEntries(Array.from({ length: total }, (_, i) => [`extra${i + 10}`, 1]));
    choose(input, file(JSON.stringify({ ...design(), ...extra(12) })));
    const ten = Object.keys(extra(10)).join(', ');
    expect(await screen.findByText(t('recipe.import.dropped', { keys: ten }))).toBeTruthy();
    expect(screen.getByText('And 2 more.')).toBeTruthy();
    choose(input, file(JSON.stringify({ ...design(), ['k'.repeat(500)]: 1 })));
    fireEvent.click(await screen.findByRole('button', { name: t('recipe.import.replaceYes') }));
    expect(
      await screen.findByText(t('recipe.import.dropped', { keys: `${'k'.repeat(79)}…` })),
    ).toBeTruthy();
    expect(screen.queryByText(/^And /)).toBeNull();
  });

  it('lists ten errors at most and says how many more there are', async () => {
    const { container, input } = setup();
    const wrong = Array.from({ length: 13 }, (_, i) => `BAD ${i}`);
    choose(input, file(serializeRecipe(design((bp) => bp.packages.add.push(...wrong)))));
    expect(await screen.findByText('And 3 more.')).toBeTruthy();
    expect(container.querySelectorAll('.recipe-import-errors li')).toHaveLength(10);
  });

  it('says a file could not be read instead of still announcing the one before', async () => {
    const { input } = setup();
    choose(input, file(serializeRecipe(design())));
    await screen.findByText(t('recipe.import.loaded', { name: 'Forge Lab' }));
    const gone = file('{}');
    vi.spyOn(gone, 'text').mockRejectedValue(new DOMException('gone', 'NotReadableError'));
    choose(input, gone);
    expect(await screen.findByText(/^That file could not be read\./)).toBeTruthy();
    expect(screen.queryByText(t('recipe.import.loaded', { name: 'Forge Lab' }))).toBeNull();
    expect(currentName()).toBe('Forge Lab');
  });

  it('clears the file input after each read so the same file can be chosen again', async () => {
    const { input } = setup();
    const setValue = vi.fn();
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: () => 'C:\\fakepath\\r.json',
      set: setValue,
    });
    choose(input, file(serializeRecipe(design())));
    await screen.findByText(t('recipe.import.loaded', { name: 'Forge Lab' }));
    expect(setValue).toHaveBeenCalledWith('');
  });

  it('imports a file dropped on the box and refuses several at once', async () => {
    setup();
    const box = screen.getByRole('region', { name: t('recipe.import.title') });
    const one = file(serializeRecipe(design()));
    fireEvent.drop(box, { dataTransfer: { files: [one, one], types: ['Files'] } });
    expect(await screen.findByText(t('recipe.import.errors.oneFile'))).toBeTruthy();
    expect(currentName()).toBe(defaultBlueprint().name);
    fireEvent.drop(box, { dataTransfer: { files: [one], types: ['Files'] } });
    expect(await screen.findByText(t('recipe.import.loaded', { name: 'Forge Lab' }))).toBeTruthy();
  });
});
