import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, api, serverUnreachable } from '../api';
import type { StepId } from '../route';
import { useBlueprint } from '../state';
import { Icon } from './Icon';

const DEBOUNCE_MS = 500;

const FOCUS: Record<StepId, RegExp[]> = {
  base: [/^auto\/config$/],
  desktop: [/desktop\.list\.chroot$/, /9050-console-boot/, /^auto\/config$/],
  packages: [/forge\.list\.chroot$/, /9000-remove-packages/, /desktop\.list\.chroot$/],
  appearance: [/kdeglobals$/, /dconf\/db\//, /xsettings\.xml$/, /wallpaper\.svg$/],
  system: [/^auto\/config$/],
  scripts: [/first-boot\.d\//, /distro-forge\/first-boot$/],
  review: [/^auto\/config$/],
};

type Status = 'loading' | 'ready' | 'stale' | 'failed' | 'offline';

export function preferredFile(step: StepId, paths: readonly string[]): string | undefined {
  for (const pattern of FOCUS[step]) {
    const match = paths.find((path) => pattern.test(path));
    if (match !== undefined) return match;
  }
  return paths[0];
}

function changedPaths(
  before: Record<string, string> | undefined,
  after: Record<string, string>,
): Set<string> {
  if (before === undefined) return new Set();
  return new Set(Object.keys(after).filter((path) => before[path] !== after[path]));
}

function splitPath(path: string): [string, string] {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? ['', path] : [path.slice(0, slash + 1), path.slice(slash + 1)];
}

export function PreviewPanel({ step }: { step: StepId }) {
  const { t } = useTranslation();
  const id = useId();
  const { blueprint } = useBlueprint();
  const [files, setFiles] = useState<Record<string, string>>();
  const [status, setStatus] = useState<Status>('loading');
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [chosen, setChosen] = useState<string>();
  const latest = useRef(0);
  const list = useRef<HTMLUListElement>(null);
  const shown = useRef<Record<string, string>>(undefined);

  useEffect(() => {
    const ticket = ++latest.current;
    const timer = setTimeout(() => {
      api.preview(blueprint).then(
        (tree) => {
          if (ticket !== latest.current) return;
          setChanged(changedPaths(shown.current, tree));
          shown.current = tree;
          setFiles(tree);
          setStatus('ready');
        },
        (error: unknown) => {
          if (ticket !== latest.current) return;
          if (error instanceof ApiError && error.status === 400) setStatus('stale');
          else setStatus(serverUnreachable(error) ? 'offline' : 'failed');
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [blueprint]);

  useEffect(() => setChosen(undefined), [step]);

  const paths = useMemo(() => Object.keys(files ?? {}).sort(), [files]);
  const focus =
    chosen !== undefined && paths.includes(chosen) ? chosen : preferredFile(step, paths);
  const content = focus !== undefined ? (files?.[focus] ?? '') : '';
  useEffect(() => {
    const container = list.current;
    const item = container?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (container == null || item == null) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < container.scrollTop) container.scrollTop = top - 4;
    else if (bottom > container.scrollTop + container.clientHeight)
      container.scrollTop = bottom - container.clientHeight + 4;
  }, [focus, files]);

  const lines = content.endsWith('\n') ? content.slice(0, -1).split('\n') : content.split('\n');

  return (
    <section className="preview" aria-labelledby={`${id}-title`} data-status={status}>
      <header className="preview-header">
        <h2 id={`${id}-title`} className="preview-title">
          {t('preview.title')}
        </h2>
        {files !== undefined && <span className="preview-count">{paths.length}</span>}
      </header>
      <p className="preview-lead">{t('preview.lead')}</p>
      {status === 'stale' && files !== undefined && (
        <p className="notice notice-warning" role="status">
          <Icon name="alert" size={16} />
          {t('preview.stale')}
        </p>
      )}
      {status === 'stale' && files === undefined && (
        <p className="notice notice-warning" role="status">
          <Icon name="alert" size={16} />
          {t('preview.invalid')}
        </p>
      )}
      {(status === 'failed' || status === 'offline') && (
        <p className="notice notice-danger" role="status">
          <Icon name="alert" size={16} />
          {status === 'offline' ? t('errors.offline') : t('preview.failed')}
        </p>
      )}
      {files === undefined && status === 'loading' && (
        <div className="preview-loading" role="status">
          <span className="spinner" aria-hidden="true" />
          {t('preview.loading')}
        </div>
      )}
      {files !== undefined && (
        <div className="preview-body">
          <ul ref={list} className="preview-files" aria-label={t('preview.files')}>
            {paths.map((path) => {
              const [dir, name] = splitPath(path);
              return (
                <li key={path}>
                  <button
                    type="button"
                    className="preview-file"
                    aria-pressed={path === focus}
                    aria-label={path}
                    title={path}
                    data-changed={changed.has(path)}
                    onClick={() => setChosen(path)}
                  >
                    <span className="preview-file-dir">{dir}</span>
                    <span className="preview-file-name">{name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {focus !== undefined && (
            <pre
              className="code preview-code"
              role="region"
              aria-label={t('preview.contents', { path: focus })}
              tabIndex={0}
            >
              <code>
                {lines.map((line, index) => (
                  <span key={index} className="code-line">
                    {line}
                    {'\n'}
                  </span>
                ))}
              </code>
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
