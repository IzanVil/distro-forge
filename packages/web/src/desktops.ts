import { type Blueprint, defaultBlueprint } from '@distro-forge/core';

export type Environment = Blueprint['desktop']['environment'];
export type DisplayManager = Blueprint['desktop']['displayManager'];
type Look = Pick<Blueprint['appearance'], 'theme' | 'icons' | 'font'>;

export const ENVIRONMENTS: readonly Environment[] = ['kde', 'gnome', 'xfce', 'none'];
export const DISPLAY_MANAGERS: readonly DisplayManager[] = ['sddm', 'gdm3', 'lightdm', 'none'];
export const RELEASES = ['trixie', 'forky', 'bookworm'] as const;

const { theme, icons, font } = defaultBlueprint().appearance;

export const DESKTOP_DEFAULTS: Record<
  Environment,
  { displayManager: DisplayManager; look?: Look }
> = {
  kde: { displayManager: 'sddm', look: { theme, icons, font } },
  gnome: {
    displayManager: 'gdm3',
    look: { theme: 'Adwaita', icons: 'Adwaita', font: 'Cantarell' },
  },
  xfce: {
    displayManager: 'lightdm',
    look: { theme: 'Adwaita', icons: 'Adwaita', font: 'DejaVu Sans' },
  },
  none: { displayManager: 'none' },
};

export const SUGGESTIONS: Record<Exclude<Environment, 'none'>, Record<keyof Look, string[]>> = {
  kde: {
    theme: ['Breeze', 'Breeze Dark'],
    icons: ['breeze', 'breeze-dark'],
    font: ['Noto Sans', 'DejaVu Sans'],
  },
  gnome: {
    theme: ['Adwaita', 'Adwaita-dark'],
    icons: ['Adwaita'],
    font: ['Cantarell', 'DejaVu Sans', 'Noto Sans'],
  },
  xfce: {
    theme: ['Adwaita', 'Adwaita-dark', 'Greybird'],
    icons: ['Adwaita', 'elementary-xfce', 'elementary-xfce-dark'],
    font: ['DejaVu Sans', 'Noto Sans'],
  },
};

export const KEYBOARDS = [
  'us',
  'gb',
  'es',
  'latam',
  'de',
  'fr',
  'it',
  'pt',
  'br',
  'ch',
  'be',
  'nl',
  'se',
  'no',
  'dk',
  'fi',
  'pl',
  'cz',
  'ru',
  'tr',
];

export const LOCALES = [
  'en_US.UTF-8',
  'en_GB.UTF-8',
  'es_ES.UTF-8',
  'es_MX.UTF-8',
  'es_AR.UTF-8',
  'ca_ES.UTF-8',
  'de_DE.UTF-8',
  'fr_FR.UTF-8',
  'it_IT.UTF-8',
  'pt_PT.UTF-8',
  'pt_BR.UTF-8',
  'nl_NL.UTF-8',
  'pl_PL.UTF-8',
];

export function timeZones(): string[] {
  const zones =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return zones.includes('UTC') ? zones : ['UTC', ...zones];
}

function sameLook(a: Look, b: Look | undefined): boolean {
  return b !== undefined && a.theme === b.theme && a.icons === b.icons && a.font === b.font;
}

export function desktopPatch(bp: Blueprint, environment: Environment) {
  const target = DESKTOP_DEFAULTS[environment];
  const untouched = Object.values(DESKTOP_DEFAULTS).some((d) => sameLook(bp.appearance, d.look));
  return {
    desktop: { environment, displayManager: target.displayManager },
    ...(untouched && target.look !== undefined ? { appearance: target.look } : {}),
  };
}
