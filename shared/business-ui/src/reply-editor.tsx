// Reply editor with an AI draft (PRV-GD-08, PRV-GD-06; Workshop PW-RPL-02, Web UI P-REV-02): tone chips that ask the
// AI for a draft, the labelled draft in an editable box ("AI draft — edit before publishing"), the AI risk note, and
// Save draft · Publish reply. Controlled: the caller keeps the text, runs the AI and the saves, and decides what is
// allowed; nothing here sends or publishes on its own (a person taps Publish). Words come as props; design-system
// field, chip and button classes.
import { useId, type ReactNode } from 'react';
import { cx } from './cx';

export interface ReplyEditorWords {
  /** Label of the text box, e.g. "Your reply". */
  label: string;
  /** Label over an AI-written text, e.g. "AI draft — edit before publishing". */
  aiLabel: string;
  /** Accessible name of the tone chips, e.g. "Tone of the AI draft". */
  tones: string;
  save: string;
  publish: string;
}

export interface ReplyEditorAction {
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
}

export interface ReplyEditorAi {
  tones: readonly { key: string; label: string }[];
  /** The tone of the draft in the box, or null. */
  tone: string | null;
  onTone: (key: string) => void;
  /** A draft is being written. */
  busy: boolean;
  /** One line about the AI: "Writing a draft…", "AI drafts are off for your business", a failure. */
  status?: string;
  /** The text in the box started from an AI draft: shows the AI label. */
  used: boolean;
}

export interface ReplyEditorProps {
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  /** Characters used, e.g. "212 / 3,000". */
  counter: string;
  hint?: string;
  words: ReplyEditorWords;
  /** The AI part; null or absent when the AI is not offered. */
  ai?: ReplyEditorAi | null;
  /** The AI risk note under the box; `alert` when the AI flagged legal, safety or privacy sensitivity. */
  risk?: { text: string; alert: boolean } | null;
  /** A form or server error, shown under the box. */
  error?: string;
  save: ReplyEditorAction;
  publish: ReplyEditorAction;
  /** Shown between the box and the actions (e.g. a new AI draft waiting to replace the text). */
  children?: ReactNode;
  /** Language of the text in the box, when known. */
  lang?: string;
  className?: string;
}

const button = (variant: 'primary' | 'secondary', busy?: boolean) =>
  cx('cp-btn', `cp-btn-${variant}`, 'cp-btn-md', 'bui-reply-action', busy && 'is-loading');

export function ReplyEditor({
  value,
  onChange,
  maxLength,
  counter,
  hint,
  words,
  ai,
  risk,
  error,
  save,
  publish,
  children,
  lang,
  className,
}: ReplyEditorProps) {
  const id = useId();
  const busy = !!save.busy || !!publish.busy;
  const described = [hint ? `${id}-h` : null, `${id}-c`, error ? `${id}-e` : null, risk ? `${id}-r` : null].filter(Boolean).join(' ');
  return (
    <section className={cx('bui-reply', className)}>
      {ai ? (
        <div className="bui-reply-ai">
          {ai.tones.length ? (
            <div className="bui-reply-tones" role="group" aria-label={words.tones}>
              {ai.tones.map((tone) => (
                <button
                  key={tone.key}
                  type="button"
                  className={cx('cp-chip', ai.tone === tone.key && 'is-selected')}
                  aria-pressed={ai.tone === tone.key}
                  disabled={ai.busy || busy}
                  onClick={() => ai.onTone(tone.key)}
                  data-tone={tone.key}
                >
                  <span>{tone.label}</span>
                </button>
              ))}
            </div>
          ) : null}
          {ai.status ? (
            <p className="bui-reply-note" role="status" aria-live="polite">
              {ai.status}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className={cx('cp-field', !!error && 'is-error')}>
        <label className="cp-field-label" htmlFor={id}>
          {words.label}
          {ai?.used ? <span className="cp-badge cp-badge-accent bui-reply-ailabel">{words.aiLabel}</span> : null}
        </label>
        <div className="cp-field-box">
          <textarea
            id={id}
            className="cp-field-input bui-reply-text"
            rows={7}
            dir="auto"
            lang={lang}
            value={value}
            maxLength={maxLength}
            aria-describedby={described}
            aria-invalid={error ? true : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
        {hint ? (
          <p id={`${id}-h`} className="cp-field-hint">
            {hint}
          </p>
        ) : null}
        <p id={`${id}-c`} className="cp-field-hint bui-reply-counter">
          {counter}
        </p>
        {error ? (
          <p id={`${id}-e`} className="cp-field-hint bui-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {risk ? (
        <p id={`${id}-r`} className={cx('bui-reply-note', risk.alert && 'is-alert')}>
          {risk.text}
        </p>
      ) : null}
      {children}
      <div className="bui-reply-actions">
        <button
          type="button"
          className={button('secondary', save.busy)}
          onClick={save.onClick}
          disabled={save.disabled || busy}
          aria-busy={save.busy || undefined}
          data-action="save"
        >
          <span className="cp-btn-label">{words.save}</span>
        </button>
        <button
          type="button"
          className={button('primary', publish.busy)}
          onClick={publish.onClick}
          disabled={publish.disabled || busy}
          aria-busy={publish.busy || undefined}
          data-action="publish"
        >
          <span className="cp-btn-label">{words.publish}</span>
        </button>
      </div>
    </section>
  );
}
