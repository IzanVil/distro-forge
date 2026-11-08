import { useCallback, useState } from 'react';
import { readStored, writeStored } from './storage';

export const THEME_KEY = 'distro-forge.theme';

export const THEMES = ['system', 'light', 'dark'] as const;

export type ThemeChoice = (typeof THEMES)[number];

function isTheme(value: string | null): value is ThemeChoice {
  return value !== null && (THEMES as readonly string[]).includes(value);
}

export function storedTheme(): ThemeChoice {
  const value = readStored(THEME_KEY);
  return isTheme(value) ? value : 'system';
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = choice;
}

export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [theme, setTheme] = useState<ThemeChoice>(storedTheme);
  const choose = useCallback((choice: ThemeChoice) => {
    applyTheme(choice);
    writeStored(THEME_KEY, choice);
    setTheme(choice);
  }, []);
  return [theme, choose];
}
