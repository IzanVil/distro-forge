import { defaultBlueprint } from '@distro-forge/core';
import { describe, expect, it } from 'vitest';
import { desktopPatch, SUGGESTIONS } from '../src/desktops';

describe('GNOME appearance defaults', () => {
  it('switches to Cantarell, the font Debian sets for GNOME because Adwaita Sans is not packaged', () => {
    expect(desktopPatch(defaultBlueprint(), 'gnome').appearance?.font).toBe('Cantarell');
  });

  it('suggests no Adwaita Sans', () => {
    expect(SUGGESTIONS.gnome.font).not.toContain('Adwaita Sans');
  });
});
