// Photos tab (provider plan PW7): /<locale>/provider/photos is PW-PHO-01 (showcases and jobs ready for photos),
// /photos/new is PW-PHO-02 (?appointment=<id> preselects the completed visit, R-17), /photos/<id> is PW-PHO-03 and
// PW-PHO-04 (check and caption, then send for the customer's approval; the push "Customer approved or declined
// showcase photos" lands here). Private pages: the proxy marks /<locale>/provider no-store and noindex.
import { redirect } from 'next/navigation';
import { WorkshopPhotoNew, WorkshopPhotos, WorkshopShowcase } from '@/features/provider';
import { localeOf, workshopMetadata, type LocaleParams } from '../../../_shared';

type Params = Promise<{ locale: string; rest?: string[] }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

export const generateMetadata = ({ params }: { params: LocaleParams }) => workshopMetadata(params, 'provider.tabs.photos');

export default async function Page({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { rest } = await params;
  const [raw, extra] = rest ?? [];
  if (!raw) return <WorkshopPhotos />;
  if (extra) redirect(`/${await localeOf(params)}/provider/photos`);
  if (raw === 'new') {
    const a = (await searchParams).appointment;
    const appointmentId = typeof a === 'string' && a ? a : null;
    return <WorkshopPhotoNew key={appointmentId ?? 'pick'} appointmentId={appointmentId} />;
  }
  const id = decodeURIComponent(raw);
  const { job, ai } = await searchParams;
  return (
    <WorkshopShowcase
      key={id}
      itemId={id}
      jobId={typeof job === 'string' && job ? job : null}
      aiState={typeof ai === 'string' ? ai : null}
    />
  );
}
