import { useTranslation } from 'react-i18next';

const LICENSE_URL = 'https://www.gnu.org/licenses/gpl-3.0.html';
const SOURCE_URL = 'https://github.com/IzanVil/distro-forge';
const PRIVACY_URL = 'https://github.com/IzanVil/distro-forge/blob/master/PRIVACY.md';

export function About() {
  const { t } = useTranslation();
  return (
    <main id="main" tabIndex={-1} className="page page-narrow">
      <header className="page-header">
        <h1 className="page-title" tabIndex={-1}>
          {t('about.title')}
        </h1>
        <p className="page-lead">{t('about.copyright')}</p>
      </header>
      <div className="about">
        <p>{t('about.license')}</p>
        <p>{t('about.warranty')}</p>
        <p>{t('about.images')}</p>
        <p>{t('about.trademark')}</p>
        <p className="about-links">
          <a className="button button-quiet" href={LICENSE_URL} target="_blank" rel="noreferrer">
            {t('about.licenseLink')}
          </a>
          <a className="button button-quiet" href={SOURCE_URL} target="_blank" rel="noreferrer">
            {t('about.sourceLink')}
          </a>
          <a className="button button-quiet" href={PRIVACY_URL} target="_blank" rel="noreferrer">
            {t('about.privacyLink')}
          </a>
        </p>
      </div>
    </main>
  );
}
