import { useTranslation } from 'react-i18next';
import { currentLanguage, LANGUAGES, setLanguage } from '../i18n';

export function LanguageSwitch() {
  const { t } = useTranslation();
  const active = currentLanguage();
  return (
    <div className="segmented" role="group" aria-label={t('language.label')}>
      {LANGUAGES.map((language) => (
        <button
          key={language}
          type="button"
          className="segmented-option"
          aria-pressed={language === active}
          aria-label={t(`language.${language}`)}
          lang={language}
          onClick={() => setLanguage(language)}
        >
          {t(`language.${language}Short`)}
        </button>
      ))}
    </div>
  );
}
