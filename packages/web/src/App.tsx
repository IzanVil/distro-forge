import { useEffect } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { Header } from './components/Header';
import { DoctorProvider, useDoctor } from './doctor';
import { i18n } from './i18n';
import { About } from './pages/About';
import { Builds } from './pages/Builds';
import { Doctor } from './pages/Doctor';
import { Progress } from './pages/Progress';
import { Wizard } from './pages/Wizard';
import { navigate, routeHref, useRoute } from './route';
import { BlueprintProvider } from './state';
import { applyTheme, storedTheme } from './theme';

const DOCTOR_SHOWN_KEY = 'distro-forge.doctorShown';

function useInitialDoctor(onWizard: boolean): void {
  const { status, ok } = useDoctor();
  useEffect(() => {
    if (status === 'loading' || ok || !onWizard) return;
    try {
      if (window.sessionStorage.getItem(DOCTOR_SHOWN_KEY) !== null) return;
      window.sessionStorage.setItem(DOCTOR_SHOWN_KEY, '1');
    } catch {
      return;
    }
    navigate({ name: 'doctor' });
  }, [status, ok, onWizard]);
}

function Shell() {
  const { t } = useTranslation();
  const route = useRoute();
  useInitialDoctor(route.name === 'step');

  useEffect(() => {
    document.title = t('app.name');
  }, [t]);

  return (
    <div className="app">
      <a
        className="skip-link"
        href={routeHref(route)}
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        {t('shell.skip')}
      </a>
      <Header />
      {route.name === 'step' && <Wizard step={route.step} />}
      {route.name === 'build' && <Progress id={route.id} />}
      {route.name === 'builds' && <Builds />}
      {route.name === 'doctor' && <Doctor />}
      {route.name === 'about' && <About />}
    </div>
  );
}

export function App() {
  useEffect(() => applyTheme(storedTheme()), []);
  return (
    <I18nextProvider i18n={i18n}>
      <DoctorProvider>
        <BlueprintProvider>
          <Shell />
        </BlueprintProvider>
      </DoctorProvider>
    </I18nextProvider>
  );
}
