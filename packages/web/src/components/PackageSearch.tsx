import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type PackageInfo, serverUnreachable } from '../api';
import { formatSize } from '../format';
import { Icon } from './Icon';

const MIN_QUERY = 2;
const DEBOUNCE_MS = 250;
const PACKAGE_NAME = /^[a-z0-9][a-z0-9+.-]+$/;

type Search =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; results: PackageInfo[] }
  | { status: 'failed'; offline: boolean };

type Option = { kind: 'package'; info: PackageInfo } | { kind: 'manual'; name: string };

export function PackageSearch({
  label,
  placeholder,
  release,
  nonFreeFirmware,
  selected,
  onPick,
}: {
  label: string;
  placeholder: string;
  release: string;
  nonFreeFirmware: boolean;
  selected: readonly string[];
  onPick: (name: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<Search>({ status: 'idle' });
  const [active, setActive] = useState(-1);
  const latest = useRef(0);
  const trimmed = query.trim().toLowerCase();

  useEffect(() => {
    const ticket = ++latest.current;
    setActive(-1);
    if (trimmed.length < MIN_QUERY) {
      setSearch({ status: 'idle' });
      return;
    }
    setSearch({ status: 'loading' });
    const timer = setTimeout(() => {
      api.searchPackages(trimmed, release, nonFreeFirmware).then(
        (results) => {
          if (ticket === latest.current) setSearch({ status: 'done', results });
        },
        (error: unknown) => {
          if (ticket === latest.current)
            setSearch({ status: 'failed', offline: serverUnreachable(error) });
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed, release, nonFreeFirmware]);

  const results = search.status === 'done' ? search.results : [];
  const manual =
    (search.status === 'failed' || (search.status === 'done' && results.length === 0)) &&
    PACKAGE_NAME.test(trimmed) &&
    !selected.includes(trimmed);
  const options: Option[] = [
    ...results.map((info): Option => ({ kind: 'package', info })),
    ...(manual ? [{ kind: 'manual', name: trimmed } as const] : []),
  ];
  const open = trimmed.length > 0;
  const optionId = (index: number) => `${id}-option-${index}`;
  const isPicked = (option: Option) =>
    option.kind === 'package' && selected.includes(option.info.name);

  const pick = (option: Option | undefined) => {
    if (option === undefined || isPicked(option)) return;
    onPick(option.kind === 'package' ? option.info.name : option.name);
    setQuery('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (options.length === 0) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + options.length) % options.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const exact = options.find((o) => (o.kind === 'package' ? o.info.name : o.name) === trimmed);
      pick(active >= 0 ? options[active] : exact);
    } else if (event.key === 'Escape') {
      setQuery('');
    }
  };

  return (
    <div className="search">
      <label className="visually-hidden" htmlFor={`${id}-input`}>
        {label}
      </label>
      <div className="search-box">
        <Icon name="search" />
        <input
          id={`${id}-input`}
          className="search-input"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-listbox`}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          value={query}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="search-results" hidden={!open}>
        {trimmed.length > 0 && trimmed.length < MIN_QUERY && (
          <p className="search-status">{t('packages.search.short')}</p>
        )}
        {search.status === 'loading' && (
          <p className="search-status" role="status">
            <span className="spinner" aria-hidden="true" />
            {t('packages.search.loading')}
          </p>
        )}
        {search.status === 'done' && results.length === 0 && (
          <p className="search-status" role="status">
            {t('packages.search.none', { query: trimmed })}
          </p>
        )}
        {search.status === 'failed' && (
          <p className="search-status search-status-error" role="status">
            {search.offline ? t('errors.offline') : t('packages.search.unavailable')}
          </p>
        )}
        <ul
          id={`${id}-listbox`}
          role="listbox"
          aria-label={t('packages.search.results')}
          className="search-list"
        >
          {options.map((option, index) => {
            const picked = isPicked(option);
            const name = option.kind === 'package' ? option.info.name : option.name;
            return (
              <li
                key={`${option.kind}-${name}`}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                aria-disabled={picked}
                data-name={name}
                className="search-option"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(option)}
              >
                {option.kind === 'package' ? (
                  <>
                    <span className="search-option-name">{option.info.name}</span>
                    <span className="search-option-description">{option.info.description}</span>
                    <span className="search-option-size">
                      {formatSize(option.info.sizeKb, t, i18n.language)}
                    </span>
                    <span className="search-option-action">
                      {picked ? t('packages.search.added') : <Icon name="plus" size={16} />}
                    </span>
                  </>
                ) : (
                  <span className="search-option-manual">
                    <Icon name="plus" size={16} />
                    {t('packages.search.addAnyway', { name })}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
