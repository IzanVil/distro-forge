import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FIELD_ERROR_MESSAGES } from '@distro-forge/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { detectLanguage, i18n, LANGUAGE_KEY } from '../src/i18n';
import en from '../src/locales/en.json';
import es from '../src/locales/es.json';
import { stubFetch } from './helpers';

const SRC = resolve(process.cwd(), 'src');

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    return typeof value === 'string' ? [[path, value] as [string, string]] : leaves(value, path);
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1] ?? '').sort();

const enTexts = new Map(leaves(en));
const esTexts = new Map(leaves(es));

describe('locale files', () => {
  it('English and Spanish have exactly the same keys', () => {
    expect([...esTexts.keys()].sort()).toEqual([...enTexts.keys()].sort());
  });

  it('every field error code has a text in both languages, and the English one matches the server', () => {
    for (const [code, message] of Object.entries(FIELD_ERROR_MESSAGES)) {
      expect(enTexts.get(`fieldErrors.${code}`), code).toBe(message);
      expect(esTexts.get(`fieldErrors.${code}`), code).toBeTruthy();
    }
  });

  it('every text is a non-empty string', () => {
    for (const [key, text] of [...enTexts, ...esTexts]) expect(text.trim(), key).not.toBe('');
  });

  it('every text uses the same placeholders in both languages', () => {
    for (const [key, text] of enTexts)
      expect(placeholders(esTexts.get(key) ?? ''), key).toEqual(placeholders(text));
  });

  it('every literal key used in the source exists in the locale files', () => {
    const used = sourceFiles(SRC).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/\bt\(\s*'([^'$`]+)'/g)].map(
        (m) => [file, m[1] ?? ''] as const,
      ),
    );
    expect(used.length).toBeGreaterThan(0);
    for (const [file, key] of used)
      expect(enTexts.has(key) || enTexts.has(`${key}_other`), `${key} in ${file}`).toBe(true);
  });

  it('components contain no hard-coded user-facing text', () => {
    for (const file of sourceFiles(SRC).filter((f) => f.endsWith('.tsx'))) {
      const source = readFileSync(file, 'utf8');
      const textNodes = [...source.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)<\//g)].map((m) =>
        m[1]?.trim(),
      );
      const attributes = [
        ...source.matchAll(/\b(aria-label|placeholder|title|alt)="([^"]*[A-Za-z][^"]*)"/g),
      ].map((m) => m[0]);
      expect([...textNodes, ...attributes], file).toEqual([]);
    }
  });
});

describe('language', () => {
  it('uses the saved choice first, then the browser languages, then English', () => {
    expect(detectLanguage('es', ['en-US'])).toBe('es');
    expect(detectLanguage(null, ['es-ES', 'en'])).toBe('es');
    expect(detectLanguage(null, ['fr-FR', 'es'])).toBe('es');
    expect(detectLanguage(null, ['fr-FR'])).toBe('en');
    expect(detectLanguage('de', ['de-DE'])).toBe('en');
  });

  describe('switching', () => {
    beforeEach(async () => {
      stubFetch();
      await i18n.changeLanguage('en');
    });

    it('relabels the wizard steps, sets the page language and remembers the choice', async () => {
      render(createElement(App));
      const steps = screen.getByRole('navigation', { name: en.wizard.steps });
      within(steps).getByText(en.steps.packages.nav);

      fireEvent.click(screen.getByRole('button', { name: es.language.es }));

      await within(steps).findByText(es.steps.packages.nav);
      expect(within(steps).queryByText(en.steps.packages.nav)).toBeNull();
      expect(document.documentElement.lang).toBe('es');
      expect(localStorage.getItem(LANGUAGE_KEY)).toBe('es');
    });
  });
});
