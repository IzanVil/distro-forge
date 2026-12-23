import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ChoiceCards } from '../components/ChoiceCards';
import { TextField } from '../components/Field';
import { ImportRecipe } from '../components/ImportRecipe';
import { RELEASES } from '../desktops';
import { useBlueprint } from '../state';

export function Base() {
  const { t } = useTranslation();
  const { blueprint, set } = useBlueprint();
  const firmwareHint = useId();
  return (
    <div className="form">
      <ImportRecipe />
      <TextField
        label={t('base.name.label')}
        hint={t('base.name.hint')}
        path="name"
        value={blueprint.name}
        onChange={(name) => set({ name })}
      />
      <ChoiceCards
        legend={t('base.release.label')}
        path="base.release"
        value={blueprint.base.release}
        columns={3}
        options={RELEASES.map((release) => ({
          value: release,
          name: t(`base.releases.${release}.name`),
          description: t(`base.releases.${release}.description`),
        }))}
        onChange={(release) => set({ base: { release } })}
      />
      <TextField
        label={t('base.mirror.label')}
        hint={t('base.mirror.hint')}
        path="base.mirror"
        type="url"
        mono
        value={blueprint.base.mirror}
        onChange={(mirror) => set({ base: { mirror } })}
      />
      <div className="field">
        <label className="field-check">
          <input
            type="checkbox"
            checked={blueprint.base.nonFreeFirmware}
            aria-describedby={firmwareHint}
            onChange={(event) => set({ base: { nonFreeFirmware: event.target.checked } })}
          />
          <span className="field-label">{t('base.firmware.label')}</span>
        </label>
        <p id={firmwareHint} className="field-hint field-check-hint">
          {t('base.firmware.hint')}
        </p>
      </div>
      <div className="field">
        <p className="field-label">{t('base.arch.label')}</p>
        <p className="field-hint">{t('base.arch.hint')}</p>
        <p className="field-static">{t('base.arch.value')}</p>
      </div>
    </div>
  );
}
