import { Icon } from './Icon';

export function FieldError({ id, message }: { id: string; message: string | undefined }) {
  return (
    <div id={id} className="field-error" aria-live="polite">
      {message?.split('\n').map((line, i) => (
        <p key={i} className="field-error-line">
          <Icon name="alert" size={15} />
          <span>{line}</span>
        </p>
      ))}
    </div>
  );
}
