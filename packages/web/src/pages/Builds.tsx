import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isoUrl, type Job, serverUnreachable } from '../api';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { navigate, type Route, routeHref } from '../route';
import { readStored, removeStored } from '../storage';
import { LAST_BUILD_KEY } from './Review';

const FINISHED: readonly Job['state'][] = ['done', 'failed', 'cancelled'];
const FIRST_STEP: Route = { name: 'step', step: 'base' };
const REFRESH_MS = 3000;

type Load =
  | { status: 'loading' }
  | { status: 'ready'; jobs: Job[] }
  | { status: 'failed'; offline: boolean; message: string };

function reason(error: unknown): { offline: boolean; message: string } {
  return {
    offline: serverUnreachable(error),
    message: error instanceof Error ? error.message : String(error),
  };
}

function DeleteControl({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState<{ offline: boolean; message: string }>();

  if (deleting) {
    return (
      <button type="button" className="button button-danger" disabled>
        <span className="spinner" aria-hidden="true" />
        {t('builds.deleting')}
      </button>
    );
  }
  if (!asking) {
    return (
      <>
        <button
          type="button"
          className="button button-quiet"
          onClick={() => {
            setFailure(undefined);
            setAsking(true);
          }}
        >
          {t('builds.delete')}
        </button>
        {failure !== undefined && (
          <p className="build-row-error" role="alert">
            {failure.offline ? t('errors.offline') : failure.message}
          </p>
        )}
      </>
    );
  }
  return (
    <div className="confirm" role="group" aria-label={t('builds.deleteQuestion')}>
      <p className="confirm-question">{t('builds.deleteQuestion')}</p>
      <div className="confirm-actions">
        <button
          type="button"
          className="button button-danger"
          onClick={() => {
            setDeleting(true);
            api.deleteBuild(id).then(onDeleted, (error: unknown) => {
              setDeleting(false);
              setAsking(false);
              setFailure(reason(error));
            });
          }}
        >
          {t('builds.confirmDelete')}
        </button>
        <button type="button" className="button button-quiet" onClick={() => setAsking(false)}>
          {t('builds.keep')}
        </button>
      </div>
    </div>
  );
}

function BuildRow({ job, onDeleted }: { job: Job; onDeleted: () => void }) {
  const { t, i18n } = useTranslation();
  const created = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(job.createdAt));
  const target: Route = { name: 'build', id: job.id };
  return (
    <li className="build-row">
      <div className="build-row-main">
        <a
          className="build-row-name"
          href={routeHref(target)}
          onClick={(event) => {
            event.preventDefault();
            navigate(target);
          }}
        >
          {job.blueprint.name}
        </a>
        <p className="build-row-meta">
          {t('progress.meta', {
            release: job.blueprint.base.release,
            desktop: t(`desktop.environments.${job.blueprint.desktop.environment}.name`),
          })}
        </p>
        <p className="build-row-meta">
          <time dateTime={job.createdAt}>{created}</time>
        </p>
      </div>
      <span className="build-row-state" data-state={job.state}>
        {t(`builds.state.${job.state}`)}
      </span>
      <div className="build-row-actions">
        {job.state === 'done' && (
          <a className="button button-primary" href={isoUrl(job.id)} download>
            <Icon name="download" size={16} />
            {t('builds.download')}
          </a>
        )}
        {FINISHED.includes(job.state) && <DeleteControl id={job.id} onDeleted={onDeleted} />}
      </div>
    </li>
  );
}

export function Builds() {
  const { t } = useTranslation();
  const [load, setLoad] = useState<Load>({ status: 'loading' });

  const refresh = useCallback(() => {
    setLoad({ status: 'loading' });
    api.listBuilds().then(
      (jobs) => setLoad({ status: 'ready', jobs }),
      (error: unknown) => setLoad({ status: 'failed', ...reason(error) }),
    );
  }, []);

  useEffect(refresh, [refresh]);

  const unfinished =
    load.status === 'ready' && load.jobs.some((job) => !FINISHED.includes(job.state));
  useEffect(() => {
    if (!unfinished) return;
    const timer = setInterval(() => {
      api.listBuilds().then(
        (jobs) =>
          setLoad((current) => (current.status === 'ready' ? { status: 'ready', jobs } : current)),
        () => undefined,
      );
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [unfinished]);

  const removeRow = (id: string) => {
    if (readStored(LAST_BUILD_KEY) === id) removeStored(LAST_BUILD_KEY);
    setLoad((current) =>
      current.status === 'ready'
        ? { status: 'ready', jobs: current.jobs.filter((job) => job.id !== id) }
        : current,
    );
  };

  return (
    <main id="main" tabIndex={-1} className="page page-narrow">
      <header className="page-header">
        <h1 className="page-title" tabIndex={-1}>
          {t('builds.title')}
        </h1>
        <p className="page-lead">{t('builds.lead')}</p>
      </header>

      {load.status === 'loading' && (
        <p className="notice notice-quiet" role="status">
          <span className="spinner" aria-hidden="true" />
          {t('builds.loading')}
        </p>
      )}
      {load.status === 'failed' && (
        <div className="notice notice-danger" role="status">
          <Icon name="alert" size={16} />
          <p>
            {load.offline ? t('errors.offline') : t('builds.loadFailed', { message: load.message })}
          </p>
          <button type="button" className="button button-quiet" onClick={refresh}>
            {t('builds.retry')}
          </button>
        </div>
      )}
      {load.status === 'ready' && load.jobs.length === 0 && (
        <EmptyState
          title={t('builds.empty.title')}
          action={
            <a
              className="button button-primary"
              href={routeHref(FIRST_STEP)}
              onClick={(event) => {
                event.preventDefault();
                navigate(FIRST_STEP);
              }}
            >
              {t('builds.empty.action')}
            </a>
          }
        >
          {t('builds.empty.body')}
        </EmptyState>
      )}
      {load.status === 'ready' && load.jobs.length > 0 && (
        <ul className="build-list" aria-label={t('builds.title')}>
          {load.jobs.map((job) => (
            <BuildRow key={job.id} job={job} onDeleted={() => removeRow(job.id)} />
          ))}
        </ul>
      )}
    </main>
  );
}
