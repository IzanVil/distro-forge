import { type Blueprint, defaultBlueprint, sameDesign } from '@distro-forge/core';
import { type DragEvent, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ReadResult, readRecipeFiles } from '../recipe-files';
import { navigate } from '../route';
import { fieldErrorText, useBlueprint } from '../state';
import { Icon } from './Icon';

type Loaded = Extract<ReadResult, { ok: true }>;
type Failed = Exclude<ReadResult, { ok: true }>;
type Outcome =
  { kind: 'failed'; result: Failed } | { kind: 'loaded'; blueprint: Blueprint; dropped: string[] };

const SHOWN = 10;
const NAME_LENGTH = 80;

function shorten(name: string): string {
  return name.length > NAME_LENGTH ? `${name.slice(0, NAME_LENGTH - 1)}…` : name;
}

function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}

export function ImportRecipe() {
  const { t } = useTranslation();
  const { blueprint, replace } = useBlueprint();
  const titleId = useId();
  const chooser = useRef<HTMLInputElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState<Loaded>();
  const [outcome, setOutcome] = useState<Outcome>();
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (pending !== undefined) confirm.current?.focus();
  }, [pending]);

  const apply = (result: Loaded) => {
    replace(result.blueprint);
    setPending(undefined);
    setOutcome({ kind: 'loaded', blueprint: result.blueprint, dropped: result.dropped });
  };

  const load = async (files: File[]) => {
    const result = await readRecipeFiles(files);
    setOutcome(undefined);
    setPending(undefined);
    if (!result.ok) {
      setOutcome({ kind: 'failed', result });
      return;
    }
    if (sameDesign(blueprint, defaultBlueprint())) apply(result);
    else setPending(result);
  };

  const scripts = outcome?.kind === 'loaded' ? outcome.blueprint.firstBoot.scripts : [];

  return (
    <section
      className="recipe-import"
      aria-labelledby={titleId}
      data-dragging={dragging ? '' : undefined}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node && event.currentTarget.contains(next))) setDragging(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(false);
        void load(Array.from(event.dataTransfer.files));
      }}
    >
      <p id={titleId} className="field-label">
        {t('recipe.import.title')}
      </p>
      <p className="field-hint">{t('recipe.import.drop')}</p>
      <button
        type="button"
        className="button button-quiet"
        onClick={() => chooser.current?.click()}
      >
        {t('recipe.import.button')}
      </button>
      <input
        ref={chooser}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          void load(files);
        }}
      />
      {pending !== undefined && (
        <div className="notice notice-warning" role="alert">
          <Icon name="alert" size={16} />
          <div>
            <p>{t('recipe.import.replace', { name: pending.blueprint.name })}</p>
            <div className="recipe-import-actions">
              <button
                ref={confirm}
                type="button"
                className="button button-primary"
                onClick={() => apply(pending)}
              >
                {t('recipe.import.replaceYes')}
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setPending(undefined)}
              >
                {t('recipe.import.replaceNo')}
              </button>
            </div>
          </div>
        </div>
      )}
      {outcome?.kind === 'failed' && (
        <div className="notice notice-danger" role="alert">
          <Icon name="alert" size={16} />
          <div>
            <p>
              {t(`recipe.import.errors.${outcome.result.reason}`, {
                version: outcome.result.reason === 'newerVersion' ? outcome.result.version : 0,
              })}
            </p>
            {outcome.result.reason === 'invalid' && (
              <ul className="recipe-import-errors">
                {outcome.result.errors.slice(0, SHOWN).map((error) => (
                  <li key={`${error.path}|${error.message}`}>
                    <code>{error.path}</code> {fieldErrorText(error, t)}
                  </li>
                ))}
              </ul>
            )}
            {outcome.result.reason === 'invalid' && outcome.result.errors.length > SHOWN && (
              <p>{t('recipe.import.more', { total: outcome.result.errors.length - SHOWN })}</p>
            )}
          </div>
        </div>
      )}
      {outcome?.kind === 'loaded' && (
        <div className="notice notice-success" role="status">
          <div>
            <p>{t('recipe.import.loaded', { name: outcome.blueprint.name })}</p>
            {outcome.dropped.length > 0 && (
              <p>
                {t('recipe.import.dropped', {
                  keys: outcome.dropped.slice(0, SHOWN).map(shorten).join(', '),
                })}
              </p>
            )}
            {outcome.dropped.length > SHOWN && (
              <p>{t('recipe.import.more', { total: outcome.dropped.length - SHOWN })}</p>
            )}
            {scripts.length > 0 && (
              <p>
                {t('recipe.import.scripts', {
                  count: scripts.length,
                  names: scripts.map((script) => script.name).join(', '),
                })}
              </p>
            )}
          </div>
          {scripts.length > 0 && (
            <button
              type="button"
              className="button button-quiet"
              onClick={() => navigate({ name: 'step', step: 'scripts' })}
            >
              {t('recipe.import.openScripts')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
