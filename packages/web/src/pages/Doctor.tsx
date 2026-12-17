import { useTranslation } from 'react-i18next';
import { CopyCommand } from '../components/CopyCommand';
import { Icon } from '../components/Icon';
import { isKnownCheck, useDoctor } from '../doctor';
import { navigate } from '../route';

export function Doctor() {
  const { t } = useTranslation();
  const { status, checks, ok, offline, refresh } = useDoctor();
  const loading = status === 'loading';

  return (
    <main id="main" tabIndex={-1} className="page page-narrow">
      <header className="page-header">
        <h1 className="page-title" tabIndex={-1}>
          {t('doctor.title')}
        </h1>
        <p className="page-lead">{t('doctor.lead')}</p>
      </header>

      {loading && checks.length === 0 && (
        <p className="notice notice-quiet" role="status">
          <span className="spinner" aria-hidden="true" />
          {t('doctor.loading')}
        </p>
      )}
      {status === 'failed' && (
        <p className="notice notice-danger" role="status">
          <Icon name="alert" size={16} />
          {offline ? t('errors.offline') : t('doctor.chip.failed')}
        </p>
      )}
      {status === 'ready' && (
        <p className={`notice ${ok ? 'notice-success' : 'notice-warning'}`} role="status">
          <Icon name={ok ? 'check' : 'alert'} size={16} />
          {ok ? t('doctor.allOk') : t('doctor.problems')}
        </p>
      )}

      {checks.length > 0 && (
        <ul className="checks" data-loading={loading}>
          {checks.map((check) => {
            const known = isKnownCheck(check.id);
            return (
              <li key={check.id} className="check" data-ok={check.ok}>
                <span className="check-icon" aria-hidden="true">
                  <Icon name={check.ok ? 'check' : 'alert'} size={16} />
                </span>
                <div className="check-body">
                  <p className="check-name">
                    {known ? t(`doctor.checks.${check.id}.name`) : check.id}
                  </p>
                  {known && (
                    <p className="check-purpose">{t(`doctor.checks.${check.id}.purpose`)}</p>
                  )}
                  {!check.ok && (
                    <div className="check-fix">
                      {known ? (
                        <>
                          <p>{t(`doctor.checks.${check.id}.fix`)}</p>
                          {(check.commands ?? []).map((command) => (
                            <CopyCommand key={command} command={command} />
                          ))}
                        </>
                      ) : (
                        check.hint !== undefined && <p>{check.hint}</p>
                      )}
                    </div>
                  )}
                </div>
                <span className="check-status">
                  {check.ok ? t('doctor.ok') : t('doctor.missing')}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="page-actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={loading}
          onClick={refresh}
        >
          {loading ? (
            <span className="spinner" aria-hidden="true" />
          ) : (
            <Icon name="refresh" size={16} />
          )}
          {t('doctor.recheck')}
        </button>
        <button
          type="button"
          className="button button-primary"
          onClick={() => navigate({ name: 'step', step: 'base' })}
        >
          {t('doctor.continue')}
        </button>
      </div>
    </main>
  );
}
