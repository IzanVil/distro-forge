import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../components/Field';
import { KEYBOARDS, LOCALES, timeZones } from '../desktops';
import { useBlueprint } from '../state';

export function System() {
  const { t } = useTranslation();
  const { blueprint, set } = useBlueprint();
  const { hostname, liveUser, timezone, keyboard, locale } = blueprint.system;
  const zones = useMemo(timeZones, []);
  return (
    <div className="form form-columns">
      <TextField
        label={t('system.hostname.label')}
        hint={t('system.hostname.hint')}
        path="system.hostname"
        mono
        value={hostname}
        onChange={(value) => set({ system: { hostname: value } })}
      />
      <TextField
        label={t('system.liveUser.label')}
        hint={t('system.liveUser.hint')}
        path="system.liveUser"
        mono
        value={liveUser}
        onChange={(value) => set({ system: { liveUser: value } })}
      />
      <TextField
        label={t('system.timezone.label')}
        hint={t('system.timezone.hint')}
        path="system.timezone"
        value={timezone}
        suggestions={zones}
        onChange={(value) => set({ system: { timezone: value } })}
      />
      <TextField
        label={t('system.keyboard.label')}
        hint={t('system.keyboard.hint')}
        path="system.keyboard"
        value={keyboard}
        suggestions={KEYBOARDS}
        onChange={(value) => set({ system: { keyboard: value } })}
      />
      <TextField
        label={t('system.locale.label')}
        hint={t('system.locale.hint')}
        path="system.locale"
        value={locale}
        suggestions={LOCALES}
        onChange={(value) => set({ system: { locale: value } })}
      />
    </div>
  );
}
