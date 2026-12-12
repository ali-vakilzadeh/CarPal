// Approval card (PRV-GD-08; Workshop PW-RPL-04, Web UI P-REV-04): "Do you recognise this customer?" for a review
// written without a CarPal appointment. It shows only what the contract's ReviewApprovalView carries — the author's
// display name, the date, the kind of work and the car — never the rating or the text, and offers the answers the
// caller passes (the contract's values; Docs/11 Ch.8: the question is about the relationship, not the opinion). The
// caller puts the note for CarPal in `children`. Words come as props; design-system button classes.
import type { ReactNode } from 'react';
import { cx } from './cx';

export interface ApprovalAnswer {
  key: string;
  label: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
}

export interface ApprovalCardProps {
  /** The question, e.g. "Do you recognise this customer?". */
  question: string;
  headingLevel?: 1 | 2;
  /** The author's display name. */
  name: string;
  /** e.g. "Review written 18 Nov". */
  dateLine: string;
  /** e.g. "Kind of work: Suspension · Control arm replacement". */
  work?: string;
  /** e.g. "BMW 3 Series". */
  vehicle?: string;
  /** e.g. "No CarPal appointment". */
  context?: string;
  /** The rules under the card ("You can't see or answer the review at this step. A low rating …"). */
  rules?: readonly string[];
  /** Accessible name of the answers, e.g. "Your answer". */
  answersLabel: string;
  answers: readonly ApprovalAnswer[];
  children?: ReactNode;
  className?: string;
}

/** Up to two initials of a display name ("Hossein A." → "HA"), for the avatar. */
export function initialsOf(name: string): string {
  const parts = name
    .replace(/[.\u200c]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return parts
    .slice(0, 2)
    .map((p) => [...p][0]!.toUpperCase())
    .join('');
}

export function ApprovalCard({
  question,
  headingLevel = 1,
  name,
  dateLine,
  work,
  vehicle,
  context,
  rules,
  answersLabel,
  answers,
  children,
  className,
}: ApprovalCardProps) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <section className={cx('bui-approval', className)}>
      <Heading className="bui-approval-question">{question}</Heading>
      <div className="bui-approval-who">
        <span className="bui-approval-person">
          <span className="bui-approval-avatar" aria-hidden="true">
            {initialsOf(name)}
          </span>
          <span className="bui-approval-name-block">
            <span className="bui-approval-name">
              <bdi>{name}</bdi>
            </span>
            <span className="bui-approval-muted">{dateLine}</span>
          </span>
        </span>
        {work ? <span className="bui-approval-line">{work}</span> : null}
        {vehicle ? (
          <span className="bui-approval-line">
            <bdi>{vehicle}</bdi>
          </span>
        ) : null}
        {context ? <span className="bui-approval-muted">{context}</span> : null}
      </div>
      {rules?.length ? (
        <ul className="bui-approval-rules">
          {rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      {children}
      <div className="bui-approval-answers" role="group" aria-label={answersLabel}>
        {answers.map((a) => (
          <button
            key={a.key}
            type="button"
            className={cx('cp-btn', `cp-btn-${a.variant ?? 'secondary'}`, 'cp-btn-md', 'cp-btn-block', a.busy && 'is-loading')}
            onClick={a.onClick}
            disabled={a.disabled || a.busy}
            aria-busy={a.busy || undefined}
            data-answer={a.key}
          >
            <span className="cp-btn-label">{a.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
