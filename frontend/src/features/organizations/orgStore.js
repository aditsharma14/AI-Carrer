// Mirrors the active org id outside React so axiosClient's request
// interceptor can attach X-Org-Id without importing OrgContext (which would
// pull React into a plain HTTP module). OrgContext is the source of truth and
// keeps this in sync; nothing else should call setActiveOrgId directly.
/** @type {any} */
let activeOrgId = null;

export function getActiveOrgId() {
  return activeOrgId;
}

export function setActiveOrgId(/** @type {any} */ orgId) {
  activeOrgId = orgId;
}

// The organization a person worked in last (P2-03). It is remembered per person, not per browser: on a shared computer the next person
// must not be opened in the previous person's company. The old key (one value for the whole browser) is dropped.
const rememberedKey = (/** @type {string} */ userId) => `activeOrg:${userId}`;

export function rememberedOrgId(/** @type {any} */ userId) {
  localStorage.removeItem('activeOrgId');
  return userId ? localStorage.getItem(rememberedKey(userId)) : null;
}

export function rememberOrgId(/** @type {any} */ userId, /** @type {any} */ orgId) {
  if (userId && orgId) localStorage.setItem(rememberedKey(userId), orgId);
}

export function forgetOrgId(/** @type {any} */ userId) {
  if (userId) localStorage.removeItem(rememberedKey(userId));
}

// An organization the person has just joined and has not been told about yet (read once, after the memberships list is loaded).
/** @type {string | null} */
let justJoinedOrgId = null;
export function announceJoinedOrg(/** @type {string | null} */ orgId) {
  justJoinedOrgId = orgId;
}
export function takeJoinedOrg() {
  const orgId = justJoinedOrgId;
  justJoinedOrgId = null;
  return orgId;
}

// Called when the API says the person is not a member of the organization named in X-Org-Id (they were removed while a page was open).
/** @type {((orgId: string) => void) | null} */
let notMemberHandler = null;
export function onNotMember(/** @type {((orgId: string) => void) | null} */ handler) {
  notMemberHandler = handler;
}
export function reportNotMember(/** @type {string} */ orgId) {
  notMemberHandler?.(orgId);
}
