import { useTranslation } from 'react-i18next';
import { FieldError } from '../components/FieldError';
import { Icon } from '../components/Icon';
import { PackageSearch } from '../components/PackageSearch';
import { useBlueprint } from '../state';

type Target = 'add' | 'remove';

function PackageList({ target }: { target: Target }) {
  const { t } = useTranslation();
  const { blueprint, set, errors } = useBlueprint();
  const names = blueprint.packages[target];
  const errorId = `packages-${target}-errors`;
  const messages = names.flatMap((_, i) => errors[`packages.${target}[${i}]`] ?? []);
  const update = (next: string[]) => set({ packages: { [target]: next } });

  return (
    <section className="package-section" aria-labelledby={`packages-${target}-title`}>
      <h2 id={`packages-${target}-title`} className="section-title">
        {t(`packages.${target}.title`)}
      </h2>
      <PackageSearch
        label={t(`packages.${target}.search`)}
        placeholder={t(`packages.${target}.placeholder`)}
        release={blueprint.base.release}
        nonFreeFirmware={blueprint.base.nonFreeFirmware}
        selected={names}
        onPick={(name) => update([...names, name])}
      />
      {names.length === 0 ? (
        <p className="package-empty">{t(`packages.${target}.empty`)}</p>
      ) : (
        <ul className="chips" aria-label={t(`packages.${target}.list`)} aria-describedby={errorId}>
          {names.map((name, i) => (
            <li
              key={name}
              className="chip"
              data-invalid={errors[`packages.${target}[${i}]`] !== undefined}
            >
              <span className="chip-name">{name}</span>
              <button
                type="button"
                className="chip-remove"
                aria-label={t('packages.chipRemove', { name })}
                onClick={() => update(names.filter((n) => n !== name))}
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <FieldError id={errorId} message={messages.length > 0 ? messages.join('\n') : undefined} />
    </section>
  );
}

export function Packages() {
  return (
    <div className="form">
      <PackageList target="add" />
      <PackageList target="remove" />
    </div>
  );
}
