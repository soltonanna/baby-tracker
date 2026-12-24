import { useId, type InputHTMLAttributes } from 'react';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  error?: string | undefined;
  /** A quiet line under the input, such as the value in other units. */
  hint?: string | undefined;
}

/** Label, input and error message, wired together for screen readers. */
export function TextField({ label, error, hint, className = '', ...rest }: TextFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  // A date needs the room more than the padding when two share a phone's width.
  const padding = rest.type === 'date' || rest.type === 'time' ? 'px-3' : 'px-4';

  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={[
          'min-h-touch w-full rounded-field border bg-surface text-base text-ink',
          padding,
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tone',
          error ? 'border-critical' : 'border-line',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      />
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
      {error ? (
        <p id={errorId} className="text-sm text-critical">
          {error}
        </p>
      ) : null}
    </div>
  );
}
