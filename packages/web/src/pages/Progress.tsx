import type { TFunction } from 'i18next';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  api,
  bootFileUrl,
  isoUrl,
  type Job,
  type JobEvent,
  serverUnreachable,
} from '../api';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { useDoctor } from '../doctor';
import {
  applyEvent,
  type BuildView,
  formatElapsed,
  isRunning,
  LogBuffer,
  PHASES,
  type Phase,
  plainLine,
  viewOfJob,
} from '../progress';
import { navigate } from '../route';
import { fieldErrorText } from '../state';
import { writeStored } from '../storage';
import { LAST_BUILD_KEY } from './Review';

const LOG_LIMIT = 1500;
const FAILED_PHASES = ['generating', 'building', 'testing'] as const;

type Load =
  | { status: 'loading' }
  | { status: 'ready'; job: Job }
  | { status: 'missing' }
  | { status: 'unreachable'; offline: boolean; message: string };

function failureLines(
  error: unknown,
  t: TFunction,
  key: 'progress.cancelFailed' | 'progress.retryFailed',
): string[] {
  if (error instanceof ApiError && error.status === 400 && error.errors.length > 0)
    return error.errors.map((item) => fieldErrorText(item, t));
  if (serverUnreachable(error)) return [t('errors.offline')];
  return [t(key, { message: error instanceof Error ? error.message : String(error) })];
}

function Failure({ lines }: { lines: string[] }) {
  return (
    <div className="notice notice-danger" role="alert">
      <Icon name="alert" size={16} />
      <div>
        {lines.map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
    </div>
  );
}

function phaseIndex(view: BuildView): number {
  if (view.state === 'done') return PHASES.length - 1;
  if (view.state === 'failed') {
    const failed = PHASES.indexOf((view.error?.phase ?? view.lastPhase) as Phase);
    return failed === -1 ? PHASES.indexOf(view.lastPhase) : failed;
  }
  return PHASES.indexOf(isRunning(view.state) ? (view.state as Phase) : view.lastPhase);
}

function stopState(view: BuildView, index: number, current: number): string {
  if (view.state === 'done') return 'complete';
  if (index < current) return 'complete';
  if (index > current) return 'pending';
  if (view.state === 'failed') return 'failed';
  if (view.state === 'cancelled') return 'cancelled';
  return 'current';
}

function PhaseRail({ view }: { view: BuildView }) {
  const { t } = useTranslation();
  const current = phaseIndex(view);
  const progress = view.state === 'done' ? 1 : current / (PHASES.length - 1);
  return (
    <ol
      className="phases"
      aria-label={t('progress.phases')}
      data-state={view.state}
      style={{ ['--progress' as string]: progress }}
    >
      {PHASES.map((phase, index) => (
        <li
          key={phase}
          className="phase"
          data-state={stopState(view, index, current)}
          aria-current={index === current ? 'step' : undefined}
        >
          <span className="phase-dot" aria-hidden="true" />
          <span className="phase-label">{t(`progress.phase.${phase}`)}</span>
        </li>
      ))}
    </ol>
  );
}

function Elapsed({ since }: { since: string }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="progress-elapsed">
      {t('progress.elapsed', { time: formatElapsed(now - Date.parse(since)) })}
    </span>
  );
}

function atBottom(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 24;
}

function LogView({ log, version }: { log: LogBuffer; version: number }) {
  const { t, i18n } = useTranslation();
  const pane = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const lastTop = useRef(0);
  const [follow, setFollow] = useState(true);
  const following = useRef(follow);
  const { start, lines } = log.tail(LOG_LIMIT);
  const number = new Intl.NumberFormat(i18n.language);

  const pin = useCallback(() => {
    const element = pane.current;
    if (following.current && element !== null) element.scrollTop = element.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    following.current = follow;
    pin();
  }, [follow, version, pin]);

  useEffect(() => {
    const target = content.current;
    if (target === null || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(pin);
    observer.observe(target);
    return () => observer.disconnect();
  }, [pin]);

  return (
    <section className="log-section" aria-labelledby="log-title">
      <div className="log-head">
        <h2 id="log-title" className="section-title">
          {t('progress.log')}
        </h2>
        <label className="toggle">
          <input
            type="checkbox"
            checked={follow}
            onChange={(event) => setFollow(event.target.checked)}
          />
          <span>{t('progress.follow')}</span>
        </label>
      </div>
      {start > 0 && (
        <p className="log-truncated">
          {t('progress.logTruncated', {
            shown: number.format(lines.length),
            total: number.format(log.length),
          })}
        </p>
      )}
      <div
        ref={pane}
        className="log"
        role="log"
        aria-live="off"
        aria-labelledby="log-title"
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget;
          const movedUp = element.scrollTop < lastTop.current - 1;
          lastTop.current = element.scrollTop;
          if (movedUp && !atBottom(element)) setFollow(false);
          else if (!following.current && atBottom(element)) setFollow(true);
        }}
      >
        <div ref={content}>
          {lines.length === 0 ? (
            <p className="log-empty">{t('progress.logEmpty')}</p>
          ) : (
            lines.map((line, i) => (
              <div
                key={start + i}
                className="log-line"
                data-marker={line.startsWith('distro-forge:')}
              >
                {line}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}

function CancelControl({ id }: { id: string }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [failure, setFailure] = useState<string[]>();

  if (stopping) {
    return (
      <button type="button" className="button button-danger" disabled>
        <span className="spinner" aria-hidden="true" />
        {t('progress.cancelling')}
      </button>
    );
  }
  if (!asking) {
    return (
      <>
        {failure !== undefined && <Failure lines={failure} />}
        <button type="button" className="button button-danger" onClick={() => setAsking(true)}>
          {t('progress.cancel')}
        </button>
      </>
    );
  }
  return (
    <div className="confirm" role="group" aria-label={t('progress.cancelQuestion')}>
      <p className="confirm-question">{t('progress.cancelQuestion')}</p>
      <div className="confirm-actions">
        <button
          type="button"
          className="button button-danger"
          onClick={() => {
            setStopping(true);
            setFailure(undefined);
            api.cancelBuild(id).catch((error: unknown) => {
              setFailure(failureLines(error, t, 'progress.cancelFailed'));
              setAsking(false);
              setStopping(false);
            });
          }}
        >
          {t('progress.confirmCancel')}
        </button>
        <button type="button" className="button button-quiet" onClick={() => setAsking(false)}>
          {t('progress.keepBuilding')}
        </button>
      </div>
    </div>
  );
}

function BootTestFiles({ id }: { id: string }) {
  const { t } = useTranslation();
  const [screenshot, setScreenshot] = useState(true);
  return (
    <div className="boot-files">
      {screenshot && (
        <img
          className="boot-screen"
          src={bootFileUrl(id, 'screenshot.png')}
          alt={t('progress.bootScreen')}
          onError={() => setScreenshot(false)}
        />
      )}
      <a
        className="button button-quiet"
        href={bootFileUrl(id, 'serial.log')}
        target="_blank"
        rel="noreferrer"
      >
        {t('progress.serialLog')}
      </a>
    </div>
  );
}

function Outcome({ job, view }: { job: Job; view: BuildView }) {
  const { t } = useTranslation();
  const [retrying, setRetrying] = useState(false);
  const [retryFailure, setRetryFailure] = useState<string[]>();
  const toWizard = () => navigate({ name: 'step', step: 'review' });

  if (view.state === 'done' && view.isoPath !== undefined) {
    const file = view.isoPath.split('/').pop() ?? view.isoPath;
    return (
      <section className="outcome outcome-done">
        <span className="outcome-badge">
          <Icon name="check" size={16} />
          {t('progress.bootPassed')}
        </span>
        <p className="outcome-file">{file}</p>
        <div className="outcome-actions">
          <a className="button button-primary button-large" href={isoUrl(job.id)} download={file}>
            <Icon name="download" size={18} />
            {t('progress.download')}
          </a>
          <button type="button" className="button button-quiet" onClick={toWizard}>
            {t('progress.wizard')}
          </button>
        </div>
      </section>
    );
  }

  if (view.state === 'failed') {
    const retry = () => {
      setRetrying(true);
      setRetryFailure(undefined);
      api.createBuild(job.blueprint).then(
        (next) => {
          writeStored(LAST_BUILD_KEY, next.id);
          navigate({ name: 'build', id: next.id });
        },
        (error: unknown) => {
          setRetrying(false);
          setRetryFailure(failureLines(error, t, 'progress.retryFailed'));
        },
      );
    };
    return (
      <section className="outcome outcome-failed">
        {view.error?.reason === 'interrupted' ? (
          <p className="outcome-text">{t('progress.interrupted')}</p>
        ) : (
          <p className="outcome-text">{t('progress.workRemoved')}</p>
        )}
        {view.error !== undefined && view.error.tail.length > 0 && (
          <section className="tail" aria-labelledby="tail-title">
            <h2 id="tail-title" className="tail-title">
              {t('progress.tail')}
            </h2>
            <pre className="code tail-code" tabIndex={0}>
              <code>
                {view.error.tail.map((line, index) => (
                  <span key={index} className="code-line">
                    {plainLine(line)}
                    {'\n'}
                  </span>
                ))}
              </code>
            </pre>
          </section>
        )}
        {view.error?.phase === 'testing' && <BootTestFiles id={job.id} />}
        {retryFailure !== undefined && <Failure lines={retryFailure} />}
        <div className="outcome-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={retrying}
            onClick={retry}
          >
            {retrying && <span className="spinner" aria-hidden="true" />}
            {t('progress.retry')}
          </button>
          <button type="button" className="button button-quiet" onClick={toWizard}>
            {t('progress.wizard')}
          </button>
        </div>
      </section>
    );
  }

  if (view.state === 'cancelled') {
    return (
      <section className="outcome">
        <div className="outcome-actions">
          <button type="button" className="button button-secondary" onClick={toWizard}>
            {t('progress.wizard')}
          </button>
        </div>
      </section>
    );
  }
  return null;
}

export function Progress({ id }: { id: string }) {
  const { t } = useTranslation();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const doctor = useDoctor();
  const [view, setView] = useState<BuildView>();
  const [connection, setConnection] = useState<'open' | 'reconnecting'>('open');
  const [version, setVersion] = useState(0);
  const log = useRef(new LogBuffer());
  const frame = useRef<number | undefined>(undefined);

  const scheduleRender = useCallback(() => {
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      setVersion((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    log.current = new LogBuffer();
    setView(undefined);
    setLoad({ status: 'loading' });
    api.getBuild(id).then(
      (job) => {
        if (!active) return;
        setLoad({ status: 'ready', job });
        setView((current) => current ?? viewOfJob(job));
        unsubscribe = api.subscribe(
          id,
          (event: JobEvent) => {
            if (event.type === 'log') {
              log.current.put(event.seq, event.line);
              scheduleRender();
            } else {
              setView((current) => applyEvent(current ?? viewOfJob(job), event));
            }
          },
          setConnection,
        );
      },
      (error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404) setLoad({ status: 'missing' });
        else
          setLoad({
            status: 'unreachable',
            offline: serverUnreachable(error),
            message: error instanceof Error ? error.message : String(error),
          });
      },
    );
    return () => {
      active = false;
      unsubscribe?.();
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
    };
  }, [id, attempt, scheduleRender]);

  const retry = () => {
    setAttempt((n) => n + 1);
    if (doctor.status === 'failed') doctor.refresh();
  };

  if (load.status === 'loading') {
    return (
      <main id="main" tabIndex={-1} className="page">
        <p className="notice notice-quiet" role="status">
          <span className="spinner" aria-hidden="true" />
          {t('progress.loading')}
        </p>
      </main>
    );
  }

  if (load.status === 'missing') {
    return (
      <main id="main" tabIndex={-1} className="page page-narrow">
        <EmptyState
          title={t('progress.missing.title')}
          action={
            <button
              type="button"
              className="button button-secondary"
              onClick={() => navigate({ name: 'step', step: 'base' })}
            >
              {t('progress.missing.action')}
            </button>
          }
        >
          {t('progress.missing.body')}
        </EmptyState>
      </main>
    );
  }

  if (load.status === 'unreachable') {
    return (
      <main id="main" tabIndex={-1} className="page page-narrow">
        <p className="notice notice-danger" role="alert">
          <Icon name="alert" size={16} />
          {load.offline ? t('errors.offline') : t('progress.loadFailed', { message: load.message })}
        </p>
        <div className="page-actions">
          <button type="button" className="button button-secondary" onClick={retry}>
            {t('progress.unreachable')}
          </button>
        </div>
      </main>
    );
  }

  const { job } = load;
  const current = view ?? viewOfJob(job);
  const running = isRunning(current.state);
  const status =
    current.state === 'failed'
      ? t(`progress.failed.${FAILED_PHASES.find((p) => p === current.error?.phase) ?? 'building'}`)
      : t(`progress.status.${current.state}`);

  return (
    <main id="main" tabIndex={-1} className="page progress-page" data-state={current.state}>
      <header className="progress-header">
        <h1 className="progress-name" tabIndex={-1}>
          {job.blueprint.name}
        </h1>
        <p className="progress-meta">
          {t('progress.meta', {
            release: job.blueprint.base.release,
            desktop: t(`desktop.environments.${job.blueprint.desktop.environment}.name`),
          })}
        </p>
      </header>

      <PhaseRail view={current} />

      <div className="progress-status">
        <p className="progress-status-text" role="status">
          {running && <span className="pulse" aria-hidden="true" />}
          {status}
        </p>
        {running && <Elapsed since={job.createdAt} />}
        {running && (
          <div className="progress-actions">
            <CancelControl key={id} id={id} />
          </div>
        )}
      </div>

      {connection === 'reconnecting' && (
        <p className="notice notice-warning" role="status">
          <span className="spinner" aria-hidden="true" />
          {t('progress.reconnecting')}
        </p>
      )}

      <Outcome job={job} view={current} />
      <LogView log={log.current} version={version} />
    </main>
  );
}
