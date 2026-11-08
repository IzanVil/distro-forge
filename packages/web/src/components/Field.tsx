import { useId, type ReactNode } from 'react';
import { useBlueprint } from '../state';
import { FieldError } from './FieldError';

export interface ControlProps {
  id: string;
  'aria-invalid': true | undefined;
  'aria-describedby': string;
}

export function Field({
  label,
  hint,
  path,
  children,
}: {
  label: string;
  hint?: string;
  path: string;
  children: (props: ControlProps) => ReactNode;
}) {
  const id = useId();
  const { errors } = useBlueprint();
  const error = errors[path];
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="field" data-invalid={error !== undefined}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {hint !== undefined && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      {children({
        id,
        'aria-invalid': error !== undefined ? true : undefined,
        'aria-describedby': hint !== undefined ? `${hintId} ${errorId}` : errorId,
      })}
      <FieldError id={errorId} message={error} />
    </div>
  );
}

export function TextField({
  label,
  hint,
  path,
  value,
  onChange,
  type = 'text',
  mono = false,
  suggestions,
  placeholder,
}: {
  label: string;
  hint?: string;
  path: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'url';
  mono?: boolean;
  suggestions?: readonly string[];
  placeholder?: string;
}) {
  const listId = useId();
  return (
    <Field label={label} path={path} {...(hint === undefined ? {} : { hint })}>
      {(control) => (
        <>
          <input
            {...control}
            className={mono ? 'input input-mono' : 'input'}
            type={type}
            value={value}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            onChange={(event) => onChange(event.target.value)}
            {...(placeholder === undefined ? {} : { placeholder })}
            {...(suggestions === undefined ? {} : { list: listId })}
          />
          {suggestions !== undefined && (
            <datalist id={listId}>
              {suggestions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          )}
        </>
      )}
    </Field>
  );
}
