// PP5.T4: who the customer of a request is, the shop's people on it, who can be assigned; and the segment of a request (PP5.T3).
import type { OrgMember, Participant } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import { segmentGroup, segmentOf } from './model';
import { assignable, customerOf, isAssigned, memberName, staffOf } from './team-model';

const p = (o: Partial<Participant>): Participant => ({
  id: 'x',
  user_id: 'u',
  display_name: 'X',
  organization_id: null,
  participant_role: 'requester',
  status: 'active',
  ...o,
});
const m = (o: Partial<OrgMember>): OrgMember => ({
  membership_id: 'm',
  version: 1,
  user_id: 'u',
  full_name: null,
  display_name: null,
  email: 'a@b',
  role: 'provider_staff',
  status: 'active',
  joined_at: null,
  ...o,
});

describe('team model (PP5.T4)', () => {
  it('finds the customer on the requester side, the requester first', () => {
    expect(customerOf([p({ participant_role: 'fleet_manager', user_id: 'fm' }), p({ user_id: 'req' })])).toBe('req');
    expect(customerOf([p({ participant_role: 'driver', user_id: 'd' }), p({ participant_role: 'fleet_manager', user_id: 'fm' })])).toBe(
      'fm',
    );
    expect(customerOf([p({ status: 'removed' }), p({ participant_role: 'technician' })])).toBeNull();
  });

  it('lists active staff, advisors first, then by name', () => {
    const list = staffOf([
      p({ id: 't2', participant_role: 'technician', display_name: 'Zed' }),
      p({ id: 't1', participant_role: 'technician', display_name: 'Amir' }),
      p({ id: 'a', participant_role: 'service_advisor', display_name: 'Mina' }),
      p({ id: 'gone', participant_role: 'technician', status: 'removed' }),
      p({ id: 'req' }),
    ]);
    expect(list.map((x) => x.id)).toEqual(['a', 't1', 't2']);
  });

  it('assigns only active provider members with an account', () => {
    const out = assignable([
      m({ user_id: 'ok' }),
      m({ user_id: null, status: 'invited' }),
      m({ user_id: 'off', status: 'suspended' }),
      m({ user_id: 'v', role: 'vendor_staff' }),
    ]);
    expect(out.map((x) => x.user_id)).toEqual(['ok']);
    expect(memberName(m({ display_name: null, full_name: 'Reza K.' }))).toBe('Reza K.');
    expect(memberName(m({}))).toBe('a@b');
  });

  it('knows a person already in a role', () => {
    const list = [p({ user_id: 'r', participant_role: 'technician' })];
    expect(isAssigned(list, 'r', 'technician')).toBe(true);
    expect(isAssigned(list, 'r', 'service_advisor')).toBe(false);
  });
});

describe('segment of a request (PP5.T3)', () => {
  it('lists checked-in cars in the workshop segment (group in_progress)', () => {
    expect(segmentOf({ status: 'requested' })).toBe('new');
    expect(segmentOf({ status: 'alternative_proposed' })).toBe('proposed');
    expect(segmentOf({ status: 'confirmed' })).toBe('upcoming');
    expect(segmentOf({ status: 'awaiting_parts' })).toBe('workshop');
    expect(segmentGroup('workshop')).toBe('in_progress');
  });
});
