import { useTranslation } from 'react-i18next';
import { navigate, routeHref, useRoute } from '../route';
import { DoctorChip } from './DoctorChip';
import { LanguageSwitch } from './LanguageSwitch';
import { ThemeSwitch } from './ThemeSwitch';

const FIRST_STEP = { name: 'step', step: 'base' } as const;
const BUILDS = { name: 'builds' } as const;

export function Header() {
  const { t } = useTranslation();
  const route = useRoute();
  return (
    <header className="topbar">
      <a
        className="brand"
        href={routeHref(FIRST_STEP)}
        aria-label={t('shell.home')}
        onClick={(event) => {
          event.preventDefault();
          navigate(FIRST_STEP);
        }}
      >
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-name">{t('app.name')}</span>
      </a>
      <div className="topbar-tools">
        <a
          className="topbar-link"
          href={routeHref(BUILDS)}
          aria-current={route.name === 'builds' ? 'page' : undefined}
          onClick={(event) => {
            event.preventDefault();
            navigate(BUILDS);
          }}
        >
          {t('builds.link')}
        </a>
        <DoctorChip />
        <LanguageSwitch />
        <ThemeSwitch />
      </div>
    </header>
  );
}
