'use client';
// "Flag or request mediation" on a review (PP10.T3; Docs/11 Ch.8). Any member may raise it for the business
// (disputes.create with raised_by_organization_id); CarPal decides and the review stays visible meanwhile. A reason is
// needed, and each person may have one open dispute per review (409 DUPLICATE); a colleague's does not count. The owner and managers follow it in the Disputes
// tab; staff cannot read that tab (disputes.mine_list of a business is P+) and are told who can. reports.create is not
// used: a report has no thread the business could follow.
import type { Dispute, OrgReview } from '@carpal/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { TextField } from '@/components/ds/text-field';
import { refused } from '@/features/portfolio';
import { Dialog } from '@/features/requests';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { uuidv7 } from '@/lib/api/uuid';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { FLAG_TYPES, MAX_REASON, MIN_REASON, reasonShort, type FlagType } from './follow-up-model';

export function FlagReview({
  r,
  orgId,
  open: known,
  disputeHref,
}: {
  r: OrgReview;
  orgId: string;
  /** The open dispute of the business about this review, when its list is read and holds it. */
  open: Dispute | null;
  /** The address of a dispute in the Disputes tab; null for staff, who cannot open it. */
  disputeHref: ((id: string) => string) | null;
}) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [shown, setShown] = useState(false);
  // Kept while the dialog is closed, so a click beside it loses nothing.
  const [type, setType] = useState<FlagType | null>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [sent, setSent] = useState<Dispute | null>(null);
  const [key, setKey] = useState(() => uuidv7());
  const status = useRef<HTMLDivElement>(null);
  const short = reasonShort(reason);

  useEffect(() => {
    if (sent) status.current?.focus();
  }, [sent]);

  const changed = () => {
    for (const op of ['reviews.org_get', 'reviews.org_list', 'disputes.mine_list']) void queryClient.invalidateQueries({ queryKey: [op] });
  };

  const send = async () => {
    setTried(true);
    setError(null);
    if (!type || short) return;
    setBusy(true);
    try {
      const d = await api.api('disputes.create', {
        body: { target: { type: 'review', id: r.id }, dispute_type: type, reason: reason.trim(), raised_by_organization_id: orgId },
        idempotencyKey: key,
      });
      setSent(d);
      setShown(false);
      changed();
    } catch (err) {
      if (refused(err)) setKey(uuidv7());
      const p = err instanceof ApiProblem ? err : null;
      // A reused key: an earlier attempt arrived and its answer was lost, so the request is open.
      if (p?.code === 'DUPLICATE' || p?.code === 'IDEMPOTENCY_KEY_REUSED') {
        setError('web.reviews.flag.duplicate');
        changed();
      } else if (p?.status === 429) setError('web.reviews.flag.tooMany');
      else if (p?.status === 403 || p?.status === 404 || p?.code === 'REFERENCE_NOT_FOUND') setError('web.reviews.flag.notAllowed');
      else if (p?.code === 'NETWORK') setError('web.reviews.flag.offline');
      else setError('web.reviews.flag.failed');
    } finally {
      setBusy(false);
    }
  };

  const followed = sent ?? known;
  return (
    <section className="cpw-stack-sm" aria-label={t('provider.replies.review.flag')} data-testid="flag-review">
      <div ref={status} tabIndex={-1}>
        {sent ? (
          <Banner tone="success" icon="check" text={t(disputeHref ? 'web.reviews.flag.sent' : 'web.reviews.flag.sentStaff')} />
        ) : null}
      </div>
      {followed && disputeHref ? (
        <p className="cpw-caption">
          {t('web.reviews.flag.open')}{' '}
          <Link href={disputeHref(followed.id)} className="cpw-link">
            {t('web.reviews.flag.follow')}
          </Link>
        </p>
      ) : null}
      {followed ? null : (
        <>
          {r.report_status === 'reported' || r.report_status === 'under_review' ? (
            <p className="cpw-caption">{t('web.reviews.flag.reported')}</p>
          ) : null}
          <div>
            <Button variant="ghost" size="sm" onClick={() => setShown(true)}>
              {t('provider.replies.review.flag')}
            </Button>
          </div>
        </>
      )}
      <Dialog
        open={shown}
        onClose={() => {
          if (!busy) setShown(false);
        }}
        title={t('provider.replies.review.flag')}
        name="flag-review"
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setShown(false)}>
              {t('common.actions.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void send()}>
              {t('web.reviews.flag.send')}
            </Button>
          </>
        }
      >
        <div className="cpw-stack-sm">
          <p className="cpw-text">{t('web.reviews.flag.intro')}</p>
          <div className="cpw-stack-xs">
            <div className="cpw-inline-buttons" role="group" aria-label={t('web.reviews.flag.type')}>
              {FLAG_TYPES.map((k) => (
                <Chip
                  key={k}
                  selected={k === type}
                  onClick={() => {
                    if (!busy) setType(k);
                  }}
                >
                  {t(`web.reviews.flag.types.${k}`)}
                </Chip>
              ))}
            </div>
            {type ? <p className="cpw-caption">{t(`web.reviews.flag.about.${type}`)}</p> : null}
            {tried && !type ? (
              <p className="cpw-error" role="alert">
                {t('web.reviews.flag.typeNeeded')}
              </p>
            ) : null}
          </div>
          <TextField
            multiline
            rows={5}
            label={t('web.reviews.flag.reason')}
            hint={t('web.reviews.flag.reasonHint', { min: MIN_REASON })}
            error={tried && short ? t('web.reviews.flag.reasonShort', { min: MIN_REASON }) : undefined}
            value={reason}
            maxLength={MAX_REASON}
            disabled={busy}
            onChange={(e) => setReason(e.target.value)}
          />
          {error ? (
            <p className="cpw-error" role="alert">
              {t(error)}
            </p>
          ) : null}
        </div>
      </Dialog>
    </section>
  );
}
