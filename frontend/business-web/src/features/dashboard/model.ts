// Pure helpers of the provider Web UI dashboard (PP5.T1, P-DASH-01). Copied in parts from
// pwa/src/features/provider/model.ts and job-model.ts (PW1.T5, PW4): page counts without totals, waiting times, today's
// jobs, the 'Finish your profile' items. The Web UI version links every item to a section of this app.
import type { Appointment } from '@carpal/api-contracts';
import { safetyFirst } from '@/features/requests';
import type { SectionKey } from '@/features/shell';

/**
 * A count from one page of a list without a total (Docs/40 Page<T> has items and next_cursor only): "50+" when the
 * server has more.
 */
export function pageCount(
  page: { items: readonly unknown[]; next_cursor: string | null } | undefined,
  number: (n: number) => string,
): string | null {
  if (!page) return null;
  return page.next_cursor ? `${number(page.items.length)}+` : number(page.items.length);
}

/** Hours and minutes of a waiting time: { h, m } for the "11 h" / "2 h 10 min" texts. */
export function splitMinutes(total: number): { h: number; m: number } {
  return { h: Math.floor(total / 60), m: total % 60 };
}

/**
 * Today's appointments: the visits booked for today (group=today) and the jobs still in the workshop from earlier days
 * (group=in_progress), each once, safety-critical first.
 */
export function floorJobs<A extends Appointment>(today: readonly A[], inWorkshop: readonly A[]): A[] {
  const byId = new Map<string, A>();
  for (const a of [...today, ...inWorkshop]) if (!byId.has(a.id)) byId.set(a.id, a);
  return safetyFirst([...byId.values()]);
}

/**
 * The first-weeks checklist (RF-07): the completeness gaps (ProviderProfile.completeness_gaps, backend
 * profile-rules.ts) the shop can act on, in the order the Workshop app shows them, each with the section that does it.
 * Reviews and response rate come with time; location verification is CarPal's check (NX-02).
 */
export const FINISH_ITEMS = [
  { gap: 'hours_set', section: 'profile' },
  { gap: 'service_categories', section: 'profile' },
  { gap: 'business_info', section: 'profile' },
  { gap: 'appointment_availability', section: 'profile' },
  { gap: 'portfolio_items', section: 'portfolio' },
  { gap: 'certifications', section: 'profile' },
] as const satisfies readonly { gap: string; section: SectionKey }[];

export type FinishItem = (typeof FINISH_ITEMS)[number];

export function finishItems(gaps: readonly string[]): FinishItem[] {
  return FINISH_ITEMS.filter((i) => gaps.includes(i.gap));
}

/** The vehicle of a job line: brand, model and series. */
export function vehicleName(a: Pick<Appointment, 'vehicle'>): string {
  return [a.vehicle.brand.text, a.vehicle.model.text, a.vehicle.series ? `(${a.vehicle.series.text})` : null].filter(Boolean).join(' ');
}
