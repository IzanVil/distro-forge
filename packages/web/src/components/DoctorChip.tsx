import { useTranslation } from 'react-i18next';
import { useDoctor } from '../doctor';
import { navigate, routeHref } from '../route';

export function DoctorChip() {
  const { t } = useTranslation();
  const { status, ok } = useDoctor();
  const tone =
    status === 'loading' ? 'loading' : status === 'failed' ? 'failed' : ok ? 'ok' : 'problems';
  return (
    <a
      className="doctor-chip"
      data-tone={tone}
      href={routeHref({ name: 'doctor' })}
      onClick={(event) => {
        event.preventDefault();
        navigate({ name: 'doctor' });
      }}
    >
      {tone === 'loading' ? (
        <span className="spinner" aria-hidden="true" />
      ) : (
        <span className="doctor-chip-dot" aria-hidden="true" />
      )}
      <span className="doctor-chip-label">{t(`doctor.chip.${tone}`)}</span>
    </a>
  );
}
