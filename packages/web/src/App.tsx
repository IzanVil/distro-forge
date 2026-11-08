import { useEffect } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { Header } from './components/Header';
import { i18n } from './i18n';
import { Wizard } from './pages/Wizard';
import { useRoute } from './route';
import { BlueprintProvider } from './state';
import { applyTheme, storedTheme } from './theme';

function Shell() {
  const { t } = useTranslation();
  const route = useRoute();

  useEffect(() => {
    document.title = t('app.name');
  }, [t]);

  return (
    <div className="app">
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        {t('shell.skip')}
      </a>
      <Header />
      <Wizard step={route.name === 'step' ? route.step : 'base'} />
    </div>
  );
}

export function App() {
  useEffect(() => applyTheme(storedTheme()), []);
  return (
    <I18nextProvider i18n={i18n}>
      <BlueprintProvider>
        <Shell />
      </BlueprintProvider>
    </I18nextProvider>
  );
}
