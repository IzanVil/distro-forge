import { useTranslation } from 'react-i18next';
import { THEMES, useTheme } from '../theme';
import { Icon } from './Icon';

export function ThemeSwitch() {
  const { t } = useTranslation();
  const [theme, choose] = useTheme();
  return (
    <div className="segmented" role="group" aria-label={t('theme.label')}>
      {THEMES.map((choice) => (
        <button
          key={choice}
          type="button"
          className="segmented-option segmented-icon"
          aria-pressed={choice === theme}
          aria-label={t(`theme.${choice}`)}
          title={t(`theme.${choice}`)}
          onClick={() => choose(choice)}
        >
          <Icon name={choice} />
        </button>
      ))}
    </div>
  );
}
