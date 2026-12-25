import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useAuth } from '../auth/AuthContext';
import { organizationsApi } from './api';
import { profileApi } from '../profile/api';
import {
  setActiveOrgId,
  getActiveOrgId,
  rememberedOrgId,
  rememberOrgId,
  forgetOrgId,
  takeJoinedOrg,
  onNotMember,
} from './orgStore';

// Exported so a test can render one component with a role, without the memberships request.
// eslint-disable-next-line react-refresh/only-export-components -- context + its hook are co-located intentionally
export const OrgContext = createContext(/** @type {any} */ (null));

// Resolves which org the rest of the app operates on, once, here — every
// downstream component reads it from context instead of independently
// figuring out tenant scope (see docs/ARCHITECTURE.md §2.4).
/**
 * @param {{ children: import('react').ReactNode }} props
 */
export function OrgProvider(/** @type {any} */ { children }) {
  const { status, user } = useAuth();
  const userId = user?.id ?? null;
  const queryClient = useQueryClient();
  // The person's explicit choice (via switchOrg) or the organization they used last time, remembered per person (P2-03).
  // activeOrgId itself is *derived* from this plus the memberships query below, rather than mirrored into its own state.
  const [choice, setChoice] = useState(
    /** @type {{ userId: any, orgId: string | null } | null} */ (null)
  );
  // This browser's own memory first, then what the server remembers (a browser that has never seen this person).
  const overrideOrgId =
    (choice && choice.userId === userId ? choice.orgId : rememberedOrgId(userId)) ??
    user?.lastOrgId ??
    null;

  const { data: memberships, isLoading } = useQuery({
    queryKey: ['memberships'],
    queryFn: organizationsApi.listMyMemberships,
    enabled: status === 'authenticated',
  });

  const activeOrgId = useMemo(() => {
    if (!memberships?.length) return null;
    const stillValid = memberships.some((/** @type {any} */ m) => m.orgId === overrideOrgId);
    return stillValid ? overrideOrgId : memberships[0].orgId;
  }, [memberships, overrideOrgId]);

  // Side effect on external systems only (the module-level store axios reads) — never React state, so this can't cascade renders.
  useEffect(() => {
    if (activeOrgId) setActiveOrgId(activeOrgId);
  }, [activeOrgId]);

  function switchOrg(/** @type {any} */ orgId, { saveOnServer = true } = {}) {
    rememberOrgId(userId, orgId);
    setChoice({ userId, orgId });
    // The server keeps it too, so the next device opens the same organization. Best effort: this browser already has it.
    if (saveOnServer) profileApi.updateProfile({ lastOrgId: orgId }).catch(() => {});
  }

  // Someone who has just joined an organization (a sign-up from its invitation link) is told so once the list has loaded.
  useEffect(() => {
    if (!memberships) return;
    const joined = takeJoinedOrg();
    const name = joined && memberships.find((/** @type {any} */ m) => m.orgId === joined)?.orgName;
    if (name) toast.success(`You joined ${name}. You are now working in it.`);
  }, [memberships]);

  // The API says this person is not in the organization the page was working in (removed, or the membership ended, while a page was
  // open). Say so, forget it, and let the refreshed list decide where they go next.
  useEffect(() => {
    onNotMember((lostOrgId) => {
      if (lostOrgId !== getActiveOrgId()) return; // an earlier request already handled it
      const name =
        memberships?.find((/** @type {any} */ m) => m.orgId === lostOrgId)?.orgName ||
        'that organization';
      forgetOrgId(userId);
      setChoice({ userId, orgId: null });
      toast(`You are no longer a member of ${name}. Your other workspace is open instead.`, {
        id: 'not-a-member',
      });
      queryClient.invalidateQueries({ queryKey: ['memberships'] });
    });
    return () => onNotMember(null);
  }, [userId, memberships, queryClient]);

  const activeMembership = memberships?.find((/** @type {any} */ m) => m.orgId === activeOrgId);

  return (
    <OrgContext.Provider
      value={{
        memberships: memberships || [],
        activeOrgId,
        role: activeMembership?.role,
        orgName: activeMembership?.orgName,
        isLoading,
        switchOrg,
      }}
    >
      {children}
    </OrgContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- context + its hook are co-located intentionally
export function useOrg() {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error('useOrg must be used within OrgProvider');
  return ctx;
}
