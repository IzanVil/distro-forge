import { type ReactNode, useId } from 'react';
import { useBlueprint } from '../state';
import { FieldError } from './FieldError';

export interface Choice<T extends string> {
  value: T;
  name: string;
  description: string;
  visual?: ReactNode;
  disabled?: boolean;
}

export function ChoiceCards<T extends string>({
  legend,
  path,
  value,
  options,
  onChange,
  note,
  columns = 2,
}: {
  legend: string;
  path: string;
  value: string;
  options: Choice<T>[];
  onChange: (value: T) => void;
  note?: string;
  columns?: 2 | 3 | 4;
}) {
  const id = useId();
  const { errors } = useBlueprint();
  const error = errors[path];
  return (
    <fieldset
      className="choices"
      aria-describedby={`${id}-error`}
      data-invalid={error !== undefined}
    >
      <legend className="field-label">{legend}</legend>
      {note !== undefined && <p className="field-hint">{note}</p>}
      <div className="choice-grid" data-columns={columns}>
        {options.map((option) => (
          <label
            key={option.value}
            className="choice"
            data-checked={option.value === value}
            data-disabled={option.disabled === true}
          >
            <input
              className="choice-input"
              type="radio"
              name={id}
              value={option.value}
              checked={option.value === value}
              disabled={option.disabled === true}
              aria-labelledby={`${id}-${option.value}-name`}
              aria-describedby={`${id}-${option.value}-description`}
              onChange={() => onChange(option.value)}
            />
            {option.visual}
            <span className="choice-text">
              <span id={`${id}-${option.value}-name`} className="choice-name">
                {option.name}
              </span>
              <span id={`${id}-${option.value}-description`} className="choice-description">
                {option.description}
              </span>
            </span>
          </label>
        ))}
      </div>
      <FieldError id={`${id}-error`} message={error} />
    </fieldset>
  );
}
