// A native select in the design system's field (the DS has no select; moved out of the onboarding portfolio step for
// PP5.T3 so the completion form and the staff picker share it; same path as pwa/src/components/fields/select-field.tsx).
import { useId } from 'react';
import { cx } from '@/components/ds/cx';
import { Icon } from '@/components/ds/icon';

export function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
  error,
  hint,
  disabled,
  required,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly { value: string; label: string }[];
  /** The first, empty option. */
  placeholder: string;
  error?: string;
  hint?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const id = `cpw-sel${useId()}`;
  const described = error || hint ? `${id}-d` : undefined;
  return (
    <div className={cx('cp-field', !!error && 'is-error')}>
      <label className="cp-field-label" htmlFor={id}>
        {label}
      </label>
      <div className="cp-field-box">
        <select
          id={id}
          className="cp-field-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
        >
          <option value="">{placeholder}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p id={described} className="cp-field-hint">
          <Icon name="alert" size={16} />
          {error}
        </p>
      ) : hint ? (
        <p id={described} className="cp-field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
