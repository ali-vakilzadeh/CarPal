// Calendar model of the provider Web UI (PP6): the days of a view by language, capacity lanes (Neda's two lifts),
// time-off bands, the whole-day time-off write at the shop (Reza's new-year week) and the buffer chips (30 to 45).
import type { Appointment, CalendarView, TimeOff } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  bufferChoices,
  hourSpan,
  isIsoDate,
  offDays,
  pickLocation,
  planDay,
  shiftAnchor,
  timeOffWrite,
  upcomingTimeOff,
  viewDays,
  visitEnd,
  weekStart,
  wholeDays,
} from './model';

const TEHRAN = 'Asia/Tehran';

const apt = (o: Partial<Appointment>): Appointment =>
  ({
    id: 'a',
    status: 'confirmed',
    safety_flag: false,
    urgency_level: 'medium',
    created_at: '2026-12-01T06:00:00Z',
    confirmed_start_at: null,
    confirmed_end_at: null,
    estimated_duration_minutes: null,
    allowed_transitions: [],
    ...o,
  }) as Appointment;

const cell = (start: string, end: string, used: number, max: number): CalendarView['capacity'][number] => ({
  location_id: 'loc',
  start_at: start,
  end_at: end,
  used,
  max,
});

describe('days of a view', () => {
  it('starts the week on Saturday in Persian and on Monday in English', () => {
    // 2026-12-16 is a Wednesday.
    expect(weekStart('2026-12-16', 6)).toBe('2026-12-12');
    expect(weekStart('2026-12-16', 1)).toBe('2026-12-14');
    expect(weekStart('2026-12-12', 6)).toBe('2026-12-12');
    expect(weekStart('2026-12-13', 1)).toBe('2026-12-07');
  });

  it('shows one day or the seven days of the week, and moves by a day or a week', () => {
    expect(viewDays('day', '2026-12-16', 6)).toEqual(['2026-12-16']);
    const week = viewDays('week', '2026-12-16', 6);
    expect(week).toHaveLength(7);
    expect(week[0]).toBe('2026-12-12');
    expect(week[6]).toBe('2026-12-18');
    expect(viewDays('week', '2026-12-31', 1).at(-1)).toBe('2027-01-03');
    expect(shiftAnchor('day', '2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftAnchor('week', '2026-12-16', -1)).toBe('2026-12-09');
  });

  it('accepts only real ISO dates from the address', () => {
    expect(isIsoDate('2026-12-16')).toBe(true);
    expect(isIsoDate('2026-13-40')).toBe(false);
    expect(isIsoDate('16/12/2026')).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });

  it('picks the location asked for, else the primary active one, else the first active one', () => {
    const locs = [
      { id: 'a', is_primary: false, status: 'active' },
      { id: 'b', is_primary: true, status: 'active' },
      { id: 'c', is_primary: false, status: 'inactive' },
    ] as const;
    expect(pickLocation(locs, 'a')?.id).toBe('a');
    expect(pickLocation(locs, 'c')?.id).toBe('b');
    expect(pickLocation(locs, null)?.id).toBe('b');
    expect(pickLocation([locs[0], locs[2]], null)?.id).toBe('a');
    expect(pickLocation([locs[2]], null)).toBeNull();
  });
});

describe('capacity lanes (P-CAL-01)', () => {
  // 09:00 and 10:00 Tehran = 05:30 and 06:30 UTC.
  const capacity = [cell('2026-12-16T05:30:00Z', '2026-12-16T06:30:00Z', 2, 2), cell('2026-12-16T06:30:00Z', '2026-12-16T07:30:00Z', 1, 2)];

  it('draws two lanes for two lifts and puts overlapping visits side by side', () => {
    const plan = planDay(
      '2026-12-16',
      [
        apt({ id: 'x', confirmed_start_at: '2026-12-16T05:30:00Z', confirmed_end_at: '2026-12-16T06:30:00Z' }),
        apt({ id: 'y', confirmed_start_at: '2026-12-16T05:30:00Z', estimated_duration_minutes: 90 }),
        apt({ id: 'z', confirmed_start_at: '2026-12-16T06:30:00Z', confirmed_end_at: '2026-12-16T07:30:00Z' }),
      ],
      capacity,
      [],
      TEHRAN,
    );
    expect(plan.lanes).toBe(2);
    expect(plan.used).toBe(3);
    expect(plan.max).toBe(4);
    const byId = Object.fromEntries(plan.items.map((p) => [p.a.id, p]));
    expect(byId.y).toMatchObject({ start: 9 * 60, end: 10 * 60 + 30, lane: 0 });
    expect(byId.x).toMatchObject({ start: 9 * 60, end: 10 * 60, lane: 1 });
    // x has ended at 10:00, so z takes its lane.
    expect(byId.z).toMatchObject({ start: 10 * 60, lane: 1 });
  });

  it('adds a lane when the shop is over its capacity, and leaves other days out', () => {
    const plan = planDay(
      '2026-12-16',
      [
        apt({ id: 'a', confirmed_start_at: '2026-12-16T05:30:00Z' }),
        apt({ id: 'b', confirmed_start_at: '2026-12-16T05:30:00Z' }),
        apt({ id: 'c', confirmed_start_at: '2026-12-16T05:30:00Z' }),
        apt({ id: 'other-day', confirmed_start_at: '2026-12-17T05:30:00Z' }),
        apt({ id: 'unbooked' }),
      ],
      capacity,
      [],
      TEHRAN,
    );
    expect(plan.lanes).toBe(3);
    expect(plan.items.map((p) => p.a.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('has one lane and no load on a day without slots, and draws a short visit at least 15 minutes long', () => {
    const plan = planDay(
      '2026-12-18',
      [apt({ confirmed_start_at: '2026-12-18T05:30:00Z', confirmed_end_at: '2026-12-18T05:35:00Z' })],
      capacity,
      [],
      TEHRAN,
    );
    expect(plan.lanes).toBe(1);
    expect(plan.used).toBeNull();
    expect(plan.max).toBeNull();
    expect(plan.items[0]!.end - plan.items[0]!.start).toBe(15);
  });

  it('ends a visit at its confirmed end, else its estimate, else after an hour', () => {
    const start = '2026-12-16T05:30:00Z';
    expect(visitEnd(apt({ confirmed_start_at: start, confirmed_end_at: '2026-12-16T06:00:00Z' }))).toBe('2026-12-16T06:00:00Z');
    expect(visitEnd(apt({ confirmed_start_at: start, estimated_duration_minutes: 45 }))).toBe('2026-12-16T06:15:00.000Z');
    expect(visitEnd(apt({ confirmed_start_at: start }))).toBe('2026-12-16T06:30:00.000Z');
    expect(visitEnd(apt({}))).toBeNull();
  });

  it('marks whole days of time off as a band over the day, and not the day after', () => {
    // 2026-12-16 00:00 to 2026-12-17 00:00 Tehran.
    const off = [{ start_at: '2026-12-15T20:30:00Z', end_at: '2026-12-16T20:30:00Z', reason: 'Yalda' }];
    expect(planDay('2026-12-16', [], capacity, off, TEHRAN).off).toEqual([{ start: 0, end: 1440, reason: 'Yalda' }]);
    expect(planDay('2026-12-17', [], capacity, off, TEHRAN).off).toEqual([]);
    expect(planDay('2026-12-15', [], capacity, off, TEHRAN).off).toEqual([]);
  });

  it('spans the hours of the slots, 08-18 when there are none', () => {
    const plan = planDay('2026-12-16', [], capacity, [], TEHRAN);
    expect(hourSpan([plan], capacity, TEHRAN)).toEqual({ from: 9, to: 11 });
    expect(hourSpan([planDay('2026-12-18', [], [], [], TEHRAN)], [], TEHRAN)).toEqual({ from: 8, to: 18 });
  });
});

describe('buffer chips (P-CAL-02)', () => {
  it('offers 45 minutes next to the set-up choices, and keeps a saved value that is not one of them', () => {
    expect(bufferChoices(30)).toContain(45);
    expect(bufferChoices(30)).toContain(30);
    expect(bufferChoices(0)).toContain(0);
    const odd = bufferChoices(20);
    expect(odd).toContain(20);
    expect([...odd]).toEqual([...odd].sort((a, b) => a - b));
  });
});

describe('time off (P-CAL-02)', () => {
  const form = { from: '2027-03-20', to: '2027-03-26', locationId: 'loc', reason: '  Nowruz  ' };

  it('blocks the new-year week as whole days at the shop', () => {
    const r = timeOffWrite(form, TEHRAN, '2026-12-13');
    expect(r).toEqual({
      body: { location_id: 'loc', start_at: '2027-03-19T20:30:00.000Z', end_at: '2027-03-26T20:30:00.000Z', reason: 'Nowruz' },
    });
  });

  it('blocks one day when the last day is empty, and every location without one', () => {
    const r = timeOffWrite({ from: '2026-12-16', to: '', locationId: null, reason: '' }, TEHRAN, '2026-12-13');
    expect(r).toEqual({ body: { start_at: '2026-12-15T20:30:00.000Z', end_at: '2026-12-16T20:30:00.000Z' } });
  });

  it('refuses a missing day, a reversed range, the past, too many days and a long note', () => {
    expect(timeOffWrite({ ...form, from: '' }, TEHRAN, '2026-12-13')).toEqual({ error: 'from' });
    expect(timeOffWrite({ ...form, to: 'x' }, TEHRAN, '2026-12-13')).toEqual({ error: 'to' });
    expect(timeOffWrite({ ...form, to: '2027-03-19' }, TEHRAN, '2026-12-13')).toEqual({ error: 'order' });
    expect(timeOffWrite({ ...form, from: '2026-12-01', to: '2026-12-12' }, TEHRAN, '2026-12-13')).toEqual({ error: 'past' });
    expect(timeOffWrite({ ...form, to: '2027-06-30' }, TEHRAN, '2026-12-13')).toEqual({ error: 'long' });
    expect(timeOffWrite({ ...form, reason: 'x'.repeat(201) }, TEHRAN, '2026-12-13')).toEqual({ error: 'reason' });
  });

  it('reads back the days a time off covers', () => {
    const t = { start_at: '2027-03-19T20:30:00Z', end_at: '2027-03-26T20:30:00Z' };
    expect(offDays(t, TEHRAN)).toEqual({ from: '2027-03-20', to: '2027-03-26' });
    expect(wholeDays(t, TEHRAN)).toBe(true);
    const part = { start_at: '2026-12-16T09:30:00Z', end_at: '2026-12-16T11:30:00Z' };
    expect(offDays(part, TEHRAN)).toEqual({ from: '2026-12-16', to: '2026-12-16' });
    expect(wholeDays(part, TEHRAN)).toBe(false);
  });

  it('lists active time off still to come, soonest first', () => {
    const now = Date.parse('2026-12-13T12:00:00Z');
    const rows = [
      { id: '1', status: 'active', start_at: '2027-03-19T20:30:00Z', end_at: '2027-03-26T20:30:00Z' },
      { id: '2', status: 'cancelled', start_at: '2026-12-20T20:30:00Z', end_at: '2026-12-21T20:30:00Z' },
      { id: '3', status: 'active', start_at: '2026-12-01T20:30:00Z', end_at: '2026-12-02T20:30:00Z' },
      { id: '4', status: 'active', start_at: '2026-12-12T20:30:00Z', end_at: '2026-12-13T20:30:00Z' },
    ] as Pick<TimeOff, 'id' | 'status' | 'start_at' | 'end_at'>[];
    expect(upcomingTimeOff(rows, now).map((t) => t.id)).toEqual(['4', '1']);
  });
});
