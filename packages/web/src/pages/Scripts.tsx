import { useTranslation } from 'react-i18next';
import { EmptyState } from '../components/EmptyState';
import { Field, TextField } from '../components/Field';
import { Icon } from '../components/Icon';
import { useBlueprint } from '../state';

type Script = { name: string; content: string };

function freeName(scripts: Script[]): string {
  const taken = new Set(scripts.map((s) => s.name));
  let n = scripts.length + 1;
  while (taken.has(`script-${n}`)) n += 1;
  return `script-${n}`;
}

export function Scripts() {
  const { t } = useTranslation();
  const { blueprint, set } = useBlueprint();
  const scripts = blueprint.firstBoot.scripts;
  const update = (next: Script[]) => set({ firstBoot: { scripts: next } });
  const change = (index: number, patch: Partial<Script>) =>
    update(scripts.map((script, i) => (i === index ? { ...script, ...patch } : script)));
  const move = (index: number, offset: -1 | 1) => {
    const next = [...scripts];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(index + offset, 0, moved);
    update(next);
  };
  const add = (
    <button
      type="button"
      className="button button-secondary"
      onClick={() => update([...scripts, { name: freeName(scripts), content: '' }])}
    >
      <Icon name="plus" size={16} />
      {t('scripts.add')}
    </button>
  );

  if (scripts.length === 0) {
    return (
      <EmptyState title={t('scripts.empty.title')} action={add}>
        {t('scripts.empty.body')}
      </EmptyState>
    );
  }

  return (
    <div className="form">
      <p className="form-note">{t('scripts.checked')}</p>
      <p className="form-note">{t('scripts.private')}</p>
      <ol className="scripts">
        {scripts.map((script, index) => {
          const label =
            script.name === '' ? t('scripts.position', { position: index + 1 }) : script.name;
          return (
            <li key={index} className="script">
              <div className="script-header">
                <span className="script-order" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="script-title">{label}</span>
                <span className="script-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t('scripts.moveUp', { name: label })}
                    title={t('scripts.moveUp', { name: label })}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <Icon name="up" size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t('scripts.moveDown', { name: label })}
                    title={t('scripts.moveDown', { name: label })}
                    disabled={index === scripts.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <Icon name="down" size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button-danger"
                    aria-label={t('scripts.delete', { name: label })}
                    title={t('scripts.delete', { name: label })}
                    onClick={() => update(scripts.filter((_, i) => i !== index))}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </span>
              </div>
              <TextField
                label={t('scripts.name.label')}
                hint={t('scripts.name.hint')}
                path={`firstBoot.scripts[${index}].name`}
                mono
                value={script.name}
                onChange={(name) => change(index, { name })}
              />
              <Field
                label={t('scripts.content.label')}
                hint={t('scripts.content.hint')}
                path={`firstBoot.scripts[${index}].content`}
              >
                {(control) => (
                  <textarea
                    {...control}
                    className="input input-mono script-content"
                    rows={8}
                    spellCheck={false}
                    autoCapitalize="off"
                    value={script.content}
                    placeholder={t('scripts.content.placeholder')}
                    onChange={(event) => change(index, { content: event.target.value })}
                  />
                )}
              </Field>
            </li>
          );
        })}
      </ol>
      <div>{add}</div>
    </div>
  );
}
