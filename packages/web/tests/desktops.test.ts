import { type Blueprint, defaultBlueprint, parseBlueprint } from '@distro-forge/core';
import { describe, expect, it } from 'vitest';
import { desktopPatch, KEYBOARDS, LOCALES, SUGGESTIONS, TIMEZONES } from '../src/desktops';

describe('GNOME appearance defaults', () => {
  it('switches to Cantarell, the font Debian sets for GNOME because Adwaita Sans is not packaged', () => {
    expect(desktopPatch(defaultBlueprint(), 'gnome').appearance?.font).toBe('Cantarell');
  });

  it('suggests no Adwaita Sans', () => {
    expect(SUGGESTIONS.gnome.font).not.toContain('Adwaita Sans');
  });
});

describe('system suggestions', () => {
  const accepted = (system: Partial<Blueprint['system']>) =>
    parseBlueprint({
      ...defaultBlueprint(),
      system: { ...defaultBlueprint().system, ...system },
    }).ok;

  it('offers only values the design accepts', () => {
    expect(TIMEZONES.filter((timezone) => !accepted({ timezone }))).toEqual([]);
    expect(KEYBOARDS.filter((keyboard) => !accepted({ keyboard }))).toEqual([]);
    expect(LOCALES.filter((locale) => !accepted({ locale }))).toEqual([]);
  });

  it('offers the current names of places browsers still list under an old one', () => {
    expect(TIMEZONES).toEqual(
      expect.arrayContaining([
        'UTC',
        'Asia/Kolkata',
        'Asia/Ho_Chi_Minh',
        'Europe/Kyiv',
        'America/Argentina/Buenos_Aires',
      ]),
    );
  });
});
