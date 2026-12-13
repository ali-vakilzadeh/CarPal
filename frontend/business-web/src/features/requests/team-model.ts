// The people of a job without React (PP5.T4: P-REQ-02 participants and private customer notes; Docs/11 Ch.5, Ch.7).
// The Appointment carries no requester user id: the customer whose private notes the shop keeps is the requester-side
// participant the server adds when the request is made (requester, or the fleet manager or coordinator who asked).
import type { OrgMember, Participant } from '@carpal/api-contracts';

export const STAFF_ROLES = ['service_advisor', 'technician'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/** The requester side, in the order the customer is looked for. */
const REQUESTER_ROLES: readonly Participant['participant_role'][] = ['requester', 'fleet_manager', 'fleet_maintenance_coordinator'];

/** Customer notes: at most this many characters (CustomerNoteWrite.body). */
export const MAX_CUSTOMER_NOTE = 2000;

const active = (p: Participant) => p.status === 'active';

/** The user id of the customer of a request, or null when no requester-side participant is listed. */
export function customerOf(participants: readonly Participant[]): string | null {
  for (const role of REQUESTER_ROLES) {
    const p = participants.find((x) => active(x) && x.participant_role === role);
    if (p) return p.user_id;
  }
  return null;
}

export const isStaffRole = (r: Participant['participant_role']): r is StaffRole => (STAFF_ROLES as readonly string[]).includes(r);

/** The shop's people on the job: active service advisors first, then technicians, by name. */
export function staffOf(participants: readonly Participant[]): Participant[] {
  return participants
    .filter((p) => active(p) && isStaffRole(p.participant_role))
    .sort(
      (a, b) =>
        STAFF_ROLES.indexOf(a.participant_role as StaffRole) - STAFF_ROLES.indexOf(b.participant_role as StaffRole) ||
        a.display_name.localeCompare(b.display_name),
    );
}

/** The members who can be assigned: active provider members with an account. */
export function assignable(members: readonly OrgMember[]): (OrgMember & { user_id: string })[] {
  return members.filter(
    (m): m is OrgMember & { user_id: string } =>
      m.status === 'active' && !!m.user_id && (m.role === 'provider_owner' || m.role === 'provider_manager' || m.role === 'provider_staff'),
  );
}

export const memberName = (m: Pick<OrgMember, 'display_name' | 'full_name' | 'email'>) => m.display_name || m.full_name || m.email;

/** Whether this person already has this role on the job. */
export const isAssigned = (participants: readonly Participant[], userId: string, role: StaffRole) =>
  participants.some((p) => active(p) && p.user_id === userId && p.participant_role === role);
