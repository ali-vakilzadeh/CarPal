// Review card (PRV-GD-08; Workshop PW-RPL-01, Web UI P-REV-01): one review about the business in the inbox — the
// rating as stars with its number, the date, an excerpt of the customer's text, the confirmation label (Verified visit,
// Approved by the business and CarPal), who wrote it and what it was about, and the reply state ("Reply draft ready",
// "No reply yet · 2 days", "Replied"). Words, dates and the address come formatted from the caller; the card links to
// the review with the app's own link component.
import type { LinkLike } from './counter-tile';
import { cx } from './cx';
import { StatusChip, type StatusTone } from './status-chip';

export interface ReviewCardProps {
  href: string;
  linkAs?: LinkLike | 'a';
  /** Overall rating, 1-5. */
  rating: number;
  /** The rating as text, e.g. "5.0" (in the reader's digits). */
  ratingText: string;
  /** Accessible name of the stars, e.g. "5 of 5 stars". */
  ratingLabel: string;
  /** The review's date, e.g. "Sat" or "2 Nov". */
  date: string;
  /** The start of the customer's text (the card clamps it to three lines). */
  excerpt: string;
  /** Language of the customer's text, for screen readers and fonts. */
  lang?: string;
  /** Confirmation label, e.g. Verified visit. */
  label?: { text: string; tone: StatusTone };
  /** Who wrote it and what it was about, e.g. "Sara M. · Suspension". */
  meta?: string;
  /** Reply state; `attention` marks a review that still needs a reply. */
  reply: { text: string; tone: StatusTone; attention?: boolean };
  /** Extra marks such as "Disputed by the business" or "Removed". */
  marks?: readonly string[];
  className?: string;
}

/** Five stars as text: the filled ones for the rating (rounded), hidden from screen readers (the label speaks). */
export function starsOf(rating: number): string {
  const n = Math.max(0, Math.min(5, Math.round(rating)));
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

export function Stars({ rating, label, text, className }: { rating: number; label: string; text?: string; className?: string }) {
  return (
    <span className={cx('bui-stars', className)} role="img" aria-label={label}>
      <span className="bui-stars-glyphs" aria-hidden="true">
        {starsOf(rating)}
      </span>
      {text ? (
        <span className="bui-stars-text" aria-hidden="true">
          {text}
        </span>
      ) : null}
    </span>
  );
}

export function ReviewCard({
  href,
  linkAs = 'a',
  rating,
  ratingText,
  ratingLabel,
  date,
  excerpt,
  lang,
  label,
  meta,
  reply,
  marks,
  className,
}: ReviewCardProps) {
  const Link = linkAs;
  return (
    <Link href={href} className={cx('bui-review', reply.attention && 'is-attention', className)}>
      <span className="bui-review-head">
        <Stars rating={rating} label={ratingLabel} text={ratingText} />
        <span className="bui-review-date">{date}</span>
      </span>
      <span className="bui-review-excerpt" dir="auto" lang={lang}>
        {excerpt}
      </span>
      {label || meta ? (
        <span className="bui-review-meta">
          {label ? <StatusChip label={label.text} tone={label.tone} /> : null}
          {meta ? <bdi>{meta}</bdi> : null}
        </span>
      ) : null}
      <span className="bui-review-chips">
        <StatusChip label={reply.text} tone={reply.tone} />
        {marks?.map((m) => (
          <StatusChip key={m} label={m} tone="danger" />
        ))}
      </span>
    </Link>
  );
}
