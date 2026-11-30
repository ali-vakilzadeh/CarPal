// Replies tab (provider plan PW5): /<locale>/provider/replies is PW-RPL-01 (tabs Reviews · Approvals, ?t= and ?f=),
// /replies/reviews/<id> is PW-RPL-02 (notification "New review"), /replies/approvals/<review id> is PW-RPL-04
// (review.approval_needed and its reminders). /replies/comments/<id> keeps a "coming soon" state until PW6, so its
// notification link never lands on a 404. Private pages: the proxy marks /<locale>/provider no-store and noindex.
import { redirect } from 'next/navigation';
import { WorkshopApproval, WorkshopReplies, WorkshopReviewReply, WorkshopSoon } from '@/features/provider';
import { localeOf, workshopMetadata, type LocaleParams } from '../../../_shared';

type Params = Promise<{ locale: string; rest?: string[] }>;

export const generateMetadata = ({ params }: { params: LocaleParams }) => workshopMetadata(params, 'provider.tabs.replies');

export default async function Page({ params }: { params: Params }) {
  const { rest } = await params;
  const [kind, raw] = rest ?? [];
  if (!kind) return <WorkshopReplies />;
  if (kind === 'comments') return <WorkshopSoon tab="comments" />;
  const id = raw ? decodeURIComponent(raw) : null;
  if (kind === 'reviews' && id) return <WorkshopReviewReply key={id} reviewId={id} />;
  if (kind === 'approvals' && id) return <WorkshopApproval key={id} reviewId={id} />;
  redirect(`/${await localeOf(params)}/provider/replies${kind === 'approvals' ? '?t=approvals' : ''}`);
}
