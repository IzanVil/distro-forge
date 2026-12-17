import { type AppearanceField, appearancePackage } from '@distro-forge/core';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '../components/EmptyState';
import { Field, TextField } from '../components/Field';
import { SUGGESTIONS } from '../desktops';
import { navigate } from '../route';
import { useBlueprint } from '../state';

const HEX = /^#[0-9a-fA-F]{6}$/;

export function Appearance() {
  const { t } = useTranslation();
  const { blueprint, set } = useBlueprint();
  const { environment } = blueprint.desktop;
  const { theme, icons, font, wallpaperColor } = blueprint.appearance;

  if (environment === 'none') {
    return (
      <EmptyState
        title={t('appearance.none.title')}
        action={
          <button
            type="button"
            className="button button-secondary"
            onClick={() => navigate({ name: 'step', step: 'desktop' })}
          >
            {t('appearance.none.action')}
          </button>
        }
      >
        {t('appearance.none.body')}
      </EmptyState>
    );
  }

  const suggestions = SUGGESTIONS[environment];
  const hint = (field: AppearanceField, value: string): string =>
    suggestions[field].includes(value) || appearancePackage(field, value) !== undefined
      ? t(`appearance.${field}.hint`)
      : `${t(`appearance.${field}.hint`)} ${t('appearance.custom')}`;
  const dark = /dark/i.test(theme);
  const swatch = HEX.test(wallpaperColor) ? wallpaperColor : '#000000';

  return (
    <div className="appearance">
      <div className="form">
        <TextField
          label={t('appearance.theme.label')}
          hint={hint('theme', theme)}
          path="appearance.theme"
          value={theme}
          suggestions={suggestions.theme}
          onChange={(value) => set({ appearance: { theme: value } })}
        />
        <TextField
          label={t('appearance.icons.label')}
          hint={hint('icons', icons)}
          path="appearance.icons"
          value={icons}
          suggestions={suggestions.icons}
          onChange={(value) => set({ appearance: { icons: value } })}
        />
        <TextField
          label={t('appearance.font.label')}
          hint={hint('font', font)}
          path="appearance.font"
          value={font}
          suggestions={suggestions.font}
          onChange={(value) => set({ appearance: { font: value } })}
        />
        <Field
          label={t('appearance.wallpaper.label')}
          hint={t('appearance.wallpaper.hint')}
          path="appearance.wallpaperColor"
        >
          {(control) => (
            <div className="color-field">
              <input
                type="color"
                className="color-swatch"
                aria-label={t('appearance.wallpaper.picker')}
                value={swatch.toLowerCase()}
                onChange={(event) => set({ appearance: { wallpaperColor: event.target.value } })}
              />
              <input
                {...control}
                className="input input-mono"
                value={wallpaperColor}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => set({ appearance: { wallpaperColor: event.target.value } })}
              />
            </div>
          )}
        </Field>
      </div>
      <figure
        className={`desk-sketch desk-sketch-${environment}`}
        data-dark={dark}
        role="img"
        aria-label={t('appearance.previewLabel')}
      >
        <span className="desk-sketch-screen" style={{ background: swatch }}>
          <span className="desk-sketch-bar" />
          <span className="desk-sketch-window">
            <span className="desk-sketch-titlebar" />
            <span
              className="desk-sketch-text"
              style={{ fontFamily: `"${font}", var(--font-sans)` }}
            >
              {t('appearance.sample')}
            </span>
          </span>
        </span>
      </figure>
    </div>
  );
}
