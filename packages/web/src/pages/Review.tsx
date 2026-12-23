import type { Blueprint } from '@distro-forge/core';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, api, serverUnreachable } from '../api';
import { ExportRecipe } from '../components/ExportRecipe';
import { Icon } from '../components/Icon';
import { useDoctor } from '../doctor';
import { navigate, routeHref, type StepId, stepOfPath } from '../route';
import { useBlueprint } from '../state';
import { readStored, writeStored } from '../storage';

export const LAST_BUILD_KEY = 'distro-forge.lastBuild';

type Row = [label: string, value: ReactNode];

function StepLink({
  step,
  children,
  className,
}: {
  step: StepId;
  children: ReactNode;
  className?: string;
}) {
  return (
    <a
      className={className}
      href={routeHref({ name: 'step', step })}
      onClick={(event) => {
        event.preventDefault();
        navigate({ name: 'step', step });
      }}
    >
      {children}
    </a>
  );
}

function Names({ names, empty }: { names: string[]; empty: string }) {
  if (names.length === 0) return <span className="summary-empty">{empty}</span>;
  return (
    <span className="summary-names">
      {names.map((name) => (
        <code key={name}>{name}</code>
      ))}
    </span>
  );
}

function Summary({ bp }: { bp: Blueprint }) {
  const { t } = useTranslation();
  const none = t('review.none');
  const groups: [StepId, Row[]][] = [
    [
      'base',
      [
        [t('review.rows.name'), bp.name],
        [t('review.rows.release'), bp.base.release],
        [t('review.rows.mirror'), <code key="mirror">{bp.base.mirror}</code>],
        [
          t('review.rows.firmware'),
          t(bp.base.nonFreeFirmware ? 'review.firmware.included' : 'review.firmware.excluded'),
        ],
      ],
    ],
    [
      'desktop',
      [
        [t('review.rows.desktop'), t(`desktop.environments.${bp.desktop.environment}.name`)],
        [t('review.rows.manager'), t(`desktop.managers.${bp.desktop.displayManager}.name`)],
      ],
    ],
    [
      'packages',
      [
        [t('review.rows.added'), <Names key="add" names={bp.packages.add} empty={none} />],
        [t('review.rows.removed'), <Names key="remove" names={bp.packages.remove} empty={none} />],
      ],
    ],
    ...(bp.desktop.environment === 'none'
      ? []
      : ([
          [
            'appearance',
            [
              [t('review.rows.theme'), bp.appearance.theme],
              [t('review.rows.icons'), bp.appearance.icons],
              [t('review.rows.font'), bp.appearance.font],
              [
                t('review.rows.wallpaper'),
                <span key="wallpaper" className="summary-color">
                  <span
                    className="summary-swatch"
                    style={{ background: bp.appearance.wallpaperColor }}
                  />
                  <code>{bp.appearance.wallpaperColor}</code>
                </span>,
              ],
            ],
          ],
        ] satisfies [StepId, Row[]][])),
    [
      'system',
      [
        [t('review.rows.hostname'), <code key="hostname">{bp.system.hostname}</code>],
        [t('review.rows.user'), <code key="user">{bp.system.liveUser}</code>],
        [t('review.rows.timezone'), bp.system.timezone],
        [t('review.rows.keyboard'), bp.system.keyboard],
        [t('review.rows.locale'), bp.system.locale],
      ],
    ],
    [
      'scripts',
      [
        [
          t('review.rows.scripts'),
          <Names key="scripts" names={bp.firstBoot.scripts.map((s) => s.name)} empty={none} />,
        ],
      ],
    ],
  ];

  return (
    <section className="summary" aria-labelledby="summary-title">
      <h2 id="summary-title" className="section-title">
        {t('review.summary')}
      </h2>
      {groups.map(([step, rows]) => (
        <div key={step} className="summary-group">
          <div className="summary-head">
            <h3 className="summary-step">{t(`steps.${step}.nav`)}</h3>
            <StepLink step={step} className="summary-edit">
              <span aria-hidden="true">{t('review.edit')}</span>
              <span className="visually-hidden">
                {t('review.editStep', { step: t(`steps.${step}.nav`) })}
              </span>
            </StepLink>
          </div>
          <dl className="summary-rows">
            {rows.map(([label, value]) => (
              <div key={label} className="summary-row">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </section>
  );
}

export function Review() {
  const { t } = useTranslation();
  const { blueprint, errors, validation, showErrors } = useBlueprint();
  const doctor = useDoctor();
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<string>();
  const lastBuild = readStored(LAST_BUILD_KEY);
  const problems = Object.entries(errors);
  const ready = doctor.ok && validation !== 'invalid' && validation !== 'pending' && !starting;

  const build = async () => {
    setStarting(true);
    setFailure(undefined);
    try {
      const job = await api.createBuild(blueprint);
      writeStored(LAST_BUILD_KEY, job.id);
      navigate({ name: 'build', id: job.id });
    } catch (error) {
      setStarting(false);
      if (error instanceof ApiError && error.status === 400 && error.errors.length > 0)
        showErrors(error.errors);
      else if (serverUnreachable(error)) setFailure(t('errors.offline'));
      else
        setFailure(
          t('review.failed', { message: error instanceof Error ? error.message : String(error) }),
        );
    }
  };

  return (
    <div className="review">
      <div className="launch">
        {problems.length > 0 && (
          <section className="problems" aria-labelledby="problems-title">
            <h2 id="problems-title" className="problems-title">
              <Icon name="alert" size={16} />
              {t('review.problems')}
            </h2>
            <ul className="problems-list">
              {problems.map(([path, message]) => {
                const step = stepOfPath(path);
                return (
                  <li key={path}>
                    <p className="problems-message">{message}</p>
                    <StepLink step={step} className="problems-link">
                      {t('review.goTo', { step: t(`steps.${step}.nav`) })}
                    </StepLink>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {!doctor.ok && doctor.status !== 'loading' && (
          <p className="notice notice-warning">
            <Icon name="alert" size={16} />
            <span>
              {t('review.blocked.doctor')}{' '}
              <a
                href={routeHref({ name: 'doctor' })}
                onClick={(event) => {
                  event.preventDefault();
                  navigate({ name: 'doctor' });
                }}
              >
                {t('review.blocked.openDoctor')}
              </a>
            </span>
          </p>
        )}
        {validation === 'pending' && (
          <p className="notice notice-quiet" role="status">
            <span className="spinner" aria-hidden="true" />
            {t('review.blocked.checking')}
          </p>
        )}
        {validation === 'unavailable' && (
          <p className="notice notice-warning" role="status">
            <Icon name="alert" size={16} />
            {t('review.blocked.unavailable')}
          </p>
        )}
        {failure !== undefined && (
          <p className="notice notice-danger" role="alert">
            <Icon name="alert" size={16} />
            {failure}
          </p>
        )}
        <button
          type="button"
          className="button button-primary button-large launch-button"
          disabled={!ready}
          onClick={() => void build()}
        >
          {starting && <span className="spinner" aria-hidden="true" />}
          {starting ? t('review.starting') : t('review.build')}
        </button>
        <p className="launch-note">{t('review.duration')}</p>
        {lastBuild !== null && (
          <a
            className="launch-last"
            href={routeHref({ name: 'build', id: lastBuild })}
            onClick={(event) => {
              event.preventDefault();
              navigate({ name: 'build', id: lastBuild });
            }}
          >
            {t('review.lastBuild')}
          </a>
        )}
        <ExportRecipe />
      </div>
      <Summary bp={blueprint} />
    </div>
  );
}
