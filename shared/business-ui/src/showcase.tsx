// Showcase composer pieces (PRV-GD-08; Workshop PW-PHO-01..04, Web UI P-POR-01 portfolio): the steps of a before/after
// showcase (Photos · Check · Send), a showcase card for the list (cover photo, title, status chip, what and when), and
// the check tile of one photo (Before/After, the plate-and-face flag with Blur or Keep, the cover choice). Words,
// image addresses and choices come from the caller; nothing here talks to a server.
import type { LinkLike } from './counter-tile';
import { cx } from './cx';
import { StatusChip, type StatusTone } from './status-chip';

export interface ShowcaseStepsProps {
  /** Accessible name of the step list, e.g. "Showcase steps". */
  label: string;
  steps: readonly { key: string; label: string }[];
  /** Index of the current step. */
  current: number;
  className?: string;
}

export function ShowcaseSteps({ label, steps, current, className }: ShowcaseStepsProps) {
  return (
    <ol className={cx('bui-job-steps', 'bui-showcase-steps', className)} aria-label={label}>
      {steps.map((s, i) => (
        <li
          key={s.key}
          className={cx('bui-job-step', i < current && 'is-done', i === current && 'is-current')}
          aria-current={i === current ? 'step' : undefined}
        >
          <span className="bui-job-dot" aria-hidden="true" />
          <span className="bui-job-step-label">{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

export interface ShowcaseCardProps {
  href: string;
  linkAs?: LinkLike | 'a';
  title: string;
  /** Language of the title. */
  lang?: string;
  /** Address of the cover thumbnail; without one the card shows an empty frame. */
  coverUrl?: string | null;
  status: { text: string; tone: StatusTone };
  /** What and when, e.g. "Brakes · 2 Nov · 4 photos". */
  meta?: string;
  /** Marks a showcase that waits on the business (a draft to finish). */
  attention?: boolean;
  className?: string;
}

export function ShowcaseCard({ href, linkAs = 'a', title, lang, coverUrl, status, meta, attention, className }: ShowcaseCardProps) {
  const Link = linkAs;
  return (
    <Link href={href} className={cx('bui-showcase', attention && 'is-attention', className)}>
      <span className="bui-showcase-cover" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed thumbnail of the business's own photo */}
        {coverUrl ? <img src={coverUrl} alt="" loading="lazy" /> : null}
      </span>
      <span className="bui-showcase-body">
        <span className="bui-showcase-title" dir="auto" lang={lang}>
          {title}
        </span>
        {meta ? <span className="bui-showcase-meta">{meta}</span> : null}
        <StatusChip label={status.text} tone={status.tone} />
      </span>
    </Link>
  );
}

export type RedactionChoice = 'blur' | 'keep';

export interface PhotoCheckProps {
  src: string | null;
  /** Accessible description of the photo, e.g. "Before photo 1". */
  alt: string;
  /** Before or After. */
  roleLabel: string;
  /** A flagged plate or face: the choice, Blur by default (the caller keeps the state). */
  flag?: {
    text: string;
    blurLabel: string;
    keepLabel: string;
    choice: RedactionChoice;
    onChoice: (c: RedactionChoice) => void;
    /** Unique radio group name for this photo. */
    name: string;
    disabled?: boolean;
  };
  /** A line under the photo, e.g. "Blurred" or "Blurring…". */
  note?: string;
  /** The cover choice: one radio of a group shared by all photos. */
  cover?: { label: string; name: string; checked: boolean; onChange: () => void; disabled?: boolean };
  className?: string;
}

export function PhotoCheck({ src, alt, roleLabel, flag, note, cover, className }: PhotoCheckProps) {
  return (
    <figure className={cx('bui-photo-check', flag && 'is-flagged', className)}>
      <span className="bui-photo-check-img">
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed image of the business's own photo */}
        {src ? <img src={src} alt={alt} loading="lazy" /> : <span className="bui-photo-check-empty">{alt}</span>}
        <span className="bui-photo-check-role">{roleLabel}</span>
      </span>
      <figcaption className="bui-photo-check-body">
        {flag ? (
          <fieldset className="bui-photo-check-flag" disabled={flag.disabled}>
            <legend>{flag.text}</legend>
            {(['blur', 'keep'] as const).map((c) => (
              <label key={c} className="bui-photo-check-option">
                <input type="radio" name={flag.name} value={c} checked={flag.choice === c} onChange={() => flag.onChoice(c)} />
                <span>{c === 'blur' ? flag.blurLabel : flag.keepLabel}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {note ? <span className="bui-photo-check-note">{note}</span> : null}
        {cover ? (
          <label className="bui-photo-check-option">
            <input type="radio" name={cover.name} checked={cover.checked} onChange={cover.onChange} disabled={cover.disabled} />
            <span>{cover.label}</span>
          </label>
        ) : null}
      </figcaption>
    </figure>
  );
}
