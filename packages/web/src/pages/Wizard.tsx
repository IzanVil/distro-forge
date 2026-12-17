import { type ComponentType, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../components/Icon';
import { PreviewPanel } from '../components/PreviewPanel';
import { navigate, routeHref, STEPS, type StepId, stepOfPath } from '../route';
import { useBlueprint } from '../state';
import { Appearance } from './Appearance';
import { Base } from './Base';
import { Desktop } from './Desktop';
import { Packages } from './Packages';
import { Review } from './Review';
import { Scripts } from './Scripts';
import { System } from './System';

const PAGES: Record<StepId, ComponentType> = {
  base: Base,
  desktop: Desktop,
  packages: Packages,
  appearance: Appearance,
  system: System,
  scripts: Scripts,
  review: Review,
};

export function Wizard({ step }: { step: StepId }) {
  const { t } = useTranslation();
  const { blueprint, errors, draftKept } = useBlueprint();
  const flagged = useMemo(() => new Set(Object.keys(errors).map(stepOfPath)), [errors]);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  const index = STEPS.indexOf(step);
  const previous = STEPS[index - 1];
  const next = STEPS[index + 1];
  const Page = PAGES[step];

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  const go = (target: StepId) => navigate({ name: 'step', step: target });

  return (
    <div className="wizard">
      <aside className="wizard-rail">
        <div className="nameplate">
          <p className="nameplate-name">
            {blueprint.name.trim() === '' ? t('wizard.untitled') : blueprint.name}
          </p>
          <p className="nameplate-meta">
            {t('wizard.base', { release: blueprint.base.release, arch: blueprint.base.arch })}
          </p>
        </div>
        <nav aria-label={t('wizard.steps')}>
          <ol className="steps">
            {STEPS.map((id, i) => (
              <li key={id} className="steps-item">
                <a
                  className="steps-link"
                  href={routeHref({ name: 'step', step: id })}
                  aria-current={id === step ? 'step' : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    go(id);
                  }}
                >
                  <span className="steps-number" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="steps-label">{t(`steps.${id}.nav`)}</span>
                  {flagged.has(id) && (
                    <span className="steps-flag">
                      <span className="visually-hidden">{t('wizard.hasErrors')}</span>
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      </aside>
      <main id="main" tabIndex={-1} className="wizard-main">
        <header className="step-header">
          <h1 ref={heading} tabIndex={-1} className="step-title">
            {t(`steps.${step}.title`)}
          </h1>
          <p className="step-lead">{t(`steps.${step}.lead`)}</p>
        </header>
        {!draftKept && (
          <p className="notice notice-warning" role="status">
            <Icon name="alert" size={16} />
            {t('wizard.draftNotKept')}
          </p>
        )}
        <div className="step-body">
          <Page />
        </div>
        <footer className="step-footer">
          {previous !== undefined && (
            <button type="button" className="button button-quiet" onClick={() => go(previous)}>
              {t('wizard.back')}
            </button>
          )}
          {next !== undefined && (
            <button
              type="button"
              className="button button-primary step-next"
              onClick={() => go(next)}
            >
              {t('wizard.next', { step: t(`steps.${next}.nav`) })}
            </button>
          )}
        </footer>
      </main>
      <PreviewPanel step={step} />
    </div>
  );
}
