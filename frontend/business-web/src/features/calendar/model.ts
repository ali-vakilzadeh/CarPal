// The calendar of the provider Web UI without React (provider plan PP6; Docs/90 P-CAL-01, P-CAL-02; Docs/11 Ch.4
// "Time off", Ch.8 "buffer from 30 to 45"). Every day and time here is a wall-clock day or time at the shop (the
// location's time zone), never the browser's: provider.calendar cuts its days in that zone too.
//   - the address: tab (calendar, hours, time off), day or week view, the day shown and the location;
//   - the days of a view: one day, or the week of the language (Saturday first in Persian, Monday first in English);
//   - capacity lanes: as many lanes as the most appointments the rules allow at one time that day (the "two lifts"),
//     appointments placed in the first lane free at their time (a lane more when the shop is over its capacity);
//   - time off as bands of a day, and the whole-day time-off write (TimeOffWrite) with its checks.
import type { Appointment, AvailabilityRule, CalendarView, Location, TimeOff, TimeOffWrite } from '@carpal/api-contracts';
import { BUFFER_CHOICES } from '@/features/onboarding';
import { wallDate, wallTime } from '@/features/requests';
import { addDaysIso, daysBetweenIso } from '@/lib/format/jalali';
import { zonedToUtc } from '@/lib/format/zoned';

// ---------------------------------------------------------------- the address

export const TABS = ['calendar', 'hours', 'timeoff'] as const;
export type CalendarTab = (typeof TABS)[number];
export const isTab = (v: string | null): v is CalendarTab => (TABS as readonly (string | null)[]).includes(v);

export type CalendarMode = 'day' | 'week';
export const isMode = (v: string | null): v is CalendarMode => v === 'day' || v === 'week';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: string | null | undefined): v is string =>
  !!v && ISO_DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The location the calendar shows: the one asked for, else the primary active one, else the first active one. */
export function pickLocation<L extends Pick<Location, 'id' | 'is_primary' | 'status'>>(
  locations: readonly L[],
  wanted: string | null,
): L | null {
  const active = locations.filter((l) => l.status !== 'inactive');
  return active.find((l) => l.id === wanted) ?? active.find((l) => l.is_primary) ?? active[0] ?? null;
}

// ---------------------------------------------------------------- days of a view

/** 0 = Sunday … 6 = Saturday of an ISO date (a calendar day: no time zone involved). */
export const dayOfWeek = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** The first day of the week (by the language: Saturday in fa, Monday in en) that holds the day. */
export function weekStart(iso: string, firstDay: number): string {
  return addDaysIso(iso, -((dayOfWeek(iso) - firstDay + 7) % 7));
}

/** The days a view shows: the day itself, or the seven days of its week. */
export function viewDays(mode: CalendarMode, anchor: string, firstDay: number): string[] {
  if (mode === 'day') return [anchor];
  const start = weekStart(anchor, firstDay);
  return Array.from({ length: 7 }, (_, i) => addDaysIso(start, i));
}

/** The anchor of the previous (-1) or next (+1) day or week. */
export const shiftAnchor = (mode: CalendarMode, anchor: string, dir: -1 | 1) => addDaysIso(anchor, dir * (mode === 'day' ? 1 : 7));

// ---------------------------------------------------------------- times of a day

/** Minutes since the shop's midnight of an instant, on the given shop day: 0 before the day, 1440 after it. */
export function minuteOfDay(iso: string, day: string, timeZone: string): number {
  const d = wallDate(iso, timeZone);
  if (d < day) return 0;
  if (d > day) return 24 * 60;
  const [h, m] = wallTime(iso, timeZone).split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/** When a booked visit ends: its confirmed end, else its start plus the estimate, else one hour. */
export function visitEnd(a: Pick<Appointment, 'confirmed_start_at' | 'confirmed_end_at' | 'estimated_duration_minutes'>): string | null {
  if (!a.confirmed_start_at) return null;
  if (a.confirmed_end_at && a.confirmed_end_at > a.confirmed_start_at) return a.confirmed_end_at;
  return new Date(Date.parse(a.confirmed_start_at) + (a.estimated_duration_minutes ?? 60) * 60_000).toISOString();
}

export interface Placed<A> {
  a: A;
  /** Minutes since the shop's midnight. */
  start: number;
  end: number;
  lane: number;
}

export interface DayPlan<A> {
  day: string;
  items: Placed<A>[];
  /** Lanes drawn: the most appointments the rules allow at one time that day, or more when the shop is over it. */
  lanes: number;
  /** Capacity over the day's slots (provider.calendar capacity cells); null when the rules offer no slots that day. */
  used: number | null;
  max: number | null;
  /** Time off of the day, as minutes since the shop's midnight. */
  off: { start: number; end: number; reason: string | null }[];
}

type Cell = CalendarView['capacity'][number];

/**
 * One day of the calendar: the visits booked that day placed in lanes (each in the first lane free at its start; a
 * short visit is drawn at least 15 minutes long so it can be seen), the time off and the capacity.
 */
export function planDay<A extends Appointment>(
  day: string,
  appointments: readonly A[],
  capacity: readonly Cell[],
  timeOff: readonly Pick<TimeOff, 'start_at' | 'end_at' | 'reason'>[],
  timeZone: string,
): DayPlan<A> {
  const cells = capacity.filter((c) => wallDate(c.start_at, timeZone) === day);
  const capLanes = cells.reduce((n, c) => Math.max(n, c.max), 0);
  const visits = appointments
    .filter((a) => a.confirmed_start_at && wallDate(a.confirmed_start_at, timeZone) === day)
    .map((a) => {
      const start = minuteOfDay(a.confirmed_start_at!, day, timeZone);
      const end = Math.max(start + 15, minuteOfDay(visitEnd(a)!, day, timeZone));
      return { a, start, end: Math.min(end, 24 * 60) };
    })
    .sort((x, y) => x.start - y.start || y.end - x.end || x.a.id.localeCompare(y.a.id));
  const laneEnds: number[] = [];
  const items = visits.map((v) => {
    let lane = laneEnds.findIndex((end) => end <= v.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = v.end;
    return { ...v, lane };
  });
  const off = timeOff
    .filter((t) => wallDate(t.start_at, timeZone) <= day && wallDate(t.end_at, timeZone) >= day)
    .map((t) => ({ start: minuteOfDay(t.start_at, day, timeZone), end: minuteOfDay(t.end_at, day, timeZone), reason: t.reason ?? null }))
    .filter((b) => b.end > b.start);
  const max = cells.reduce((n, c) => n + c.max, 0);
  const used = cells.reduce((n, c) => n + c.used, 0);
  return {
    day,
    items,
    lanes: Math.max(1, capLanes, laneEnds.length),
    used: max > 0 ? used : null,
    max: max > 0 ? max : null,
    off,
  };
}

/** The hours the grid shows: from the earliest slot or visit to the latest, whole hours, 08-18 when there is none. */
export function hourSpan(days: readonly DayPlan<unknown>[], capacity: readonly Cell[], timeZone: string): { from: number; to: number } {
  let from = Infinity;
  let to = -Infinity;
  for (const d of days) {
    for (const c of capacity) {
      if (wallDate(c.start_at, timeZone) !== d.day) continue;
      from = Math.min(from, minuteOfDay(c.start_at, d.day, timeZone));
      to = Math.max(to, minuteOfDay(c.end_at, d.day, timeZone) || 24 * 60);
    }
    for (const p of d.items) {
      from = Math.min(from, p.start);
      to = Math.max(to, p.end);
    }
  }
  if (!Number.isFinite(from)) return { from: 8, to: 18 };
  return { from: Math.floor(from / 60), to: Math.min(24, Math.max(Math.ceil(to / 60), Math.floor(from / 60) + 1)) };
}

// ---------------------------------------------------------------- availability settings (PP6.T2)

/** Breaks between appointments offered in the settings: the set-up's choices and 45 (Docs/11 Ch.8). */
export const SETTINGS_BUFFERS = [...new Set<number>([...BUFFER_CHOICES, 45])].sort((a, b) => a - b);

/** The buffer chips: the choices, and a saved value that is not one of them (a rule made elsewhere), in order. */
export function bufferChoices(saved: number): number[] {
  return SETTINGS_BUFFERS.includes(saved) ? SETTINGS_BUFFERS : [...SETTINGS_BUFFERS, saved].sort((a, b) => a - b);
}

/** The rules of a location that are on (rules of other locations and turned-off rules are left alone). */
export const locationRules = (rules: readonly AvailabilityRule[], locationId: string) =>
  rules.filter((r) => r.location_id === locationId && r.status !== 'inactive');

// ---------------------------------------------------------------- time off (PP6.T3)

export const MAX_REASON = 200;
/** Days one time off may hold: 90 is more than any holiday; a longer closure is a change of the hours. */
export const MAX_OFF_DAYS = 90;

export interface TimeOffForm {
  from: string;
  to: string;
  /** null: every location of the business. */
  locationId: string | null;
  reason: string;
}

export type TimeOffError = 'from' | 'to' | 'order' | 'past' | 'long' | 'reason';

/**
 * Whole days off at the shop: from the first day's midnight to the midnight after the last day, in the shop's time
 * zone (public.availability then offers no slot on those days). Errors in the order the form shows them.
 */
export function timeOffWrite(form: TimeOffForm, timeZone: string, today: string): { body: TimeOffWrite } | { error: TimeOffError } {
  if (!isIsoDate(form.from)) return { error: 'from' };
  const to = form.to || form.from;
  if (!isIsoDate(to)) return { error: 'to' };
  if (to < form.from) return { error: 'order' };
  if (form.from < today) return { error: 'past' };
  if (daysBetweenIso(form.from, to) + 1 > MAX_OFF_DAYS) return { error: 'long' };
  const reason = form.reason.trim();
  if (reason.length > MAX_REASON) return { error: 'reason' };
  return {
    body: {
      ...(form.locationId ? { location_id: form.locationId } : {}),
      start_at: zonedToUtc(form.from, 0, timeZone),
      end_at: zonedToUtc(addDaysIso(to, 1), 0, timeZone),
      ...(reason ? { reason } : {}),
    },
  };
}

/** The shop days a time off covers: its first day and its last (an end at midnight belongs to the day before). */
export function offDays(t: Pick<TimeOff, 'start_at' | 'end_at'>, timeZone: string): { from: string; to: string } {
  const from = wallDate(t.start_at, timeZone);
  const endsAtMidnight = wallTime(t.end_at, timeZone) === '00:00';
  const last = wallDate(t.end_at, timeZone);
  const to = endsAtMidnight && last > from ? addDaysIso(last, -1) : last;
  return { from, to };
}

/** Whether a time off covers whole days (from midnight to midnight at the shop). */
export const wholeDays = (t: Pick<TimeOff, 'start_at' | 'end_at'>, timeZone: string) =>
  wallTime(t.start_at, timeZone) === '00:00' && wallTime(t.end_at, timeZone) === '00:00';

/** Time off still to come or running, soonest first (time_off_list also returns cancelled rows). */
export function upcomingTimeOff<T extends Pick<TimeOff, 'status' | 'start_at' | 'end_at'>>(rows: readonly T[], now: number): T[] {
  return rows.filter((t) => t.status === 'active' && Date.parse(t.end_at) > now).sort((a, b) => a.start_at.localeCompare(b.start_at));
}
