// Team rules without React (PP12.T1): which role may be given, and what the signed-in member may do to a row. They
// follow Docs/40 §5 (the owner changes roles and suspends; a manager invites managers and staff and removes strictly
// lower roles); the server decides.
import type { OrgMember } from '@carpal/api-contracts';
import type { StatusTone } from '@carpal/business-ui';
import { PROVIDER_ROLES, type ProviderRole } from '@/features/shell';

/** From the most to the least access, as the page explains them. */
export const ROLES_DOWN: readonly ProviderRole[] = [...PROVIDER_ROLES];

export const MEMBER_TONE: Record<OrgMember['status'], StatusTone> = {
  active: 'success',
  invited: 'signal',
  suspended: 'danger',
  removed: 'neutral',
};

export const inviteRoles = (mine: ProviderRole): readonly ProviderRole[] =>
  mine === 'provider_owner' ? ROLES_DOWN : mine === 'provider_manager' ? ['provider_manager', 'provider_staff'] : [];

export type MemberAction = 'role' | 'suspend' | 'reactivate' | 'remove' | 'cancelInvite' | 'leave';

/** The actions offered on a row. Nobody changes their own role or state; an owner may leave (the last one cannot). */
export function memberActions(m: Pick<OrgMember, 'status' | 'role'>, mine: ProviderRole, isSelf: boolean): MemberAction[] {
  if (m.status === 'removed') return [];
  if (isSelf) return mine === 'provider_owner' ? ['leave'] : [];
  if (mine !== 'provider_owner' && !(mine === 'provider_manager' && m.role === 'provider_staff')) return [];
  if (m.status === 'invited') return ['cancelInvite'];
  if (mine !== 'provider_owner') return ['remove'];
  return m.status === 'suspended' ? ['role', 'reactivate', 'remove'] : ['role', 'suspend', 'remove'];
}
