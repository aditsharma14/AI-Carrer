// The audit log in words (P2-18). The server records an action name (`member.role_changed`), a few details and, for requests no one wrote
// a specific entry for, the web request itself (`http.post /api/v1/jobs`). A person reads "Changed a member's role to Interviewer".

const ROLE = {
  org_admin: 'Org admin',
  hiring_manager: 'Hiring manager',
  recruiter: 'Recruiter',
  interviewer: 'Interviewer',
  seeker: 'Seeker',
};

/** @param {unknown} value */
const word = (value) => {
  const text = String(value ?? '');
  return /** @type {any} */ (ROLE)[text] ?? text.replace(/[_.]+/g, ' ');
};

const VERB = { post: 'Created', put: 'Replaced', patch: 'Changed', delete: 'Deleted' };
// A request that is not "make one of these": what it does, by its last path segment.
const SPECIAL = {
  match: 'Ran job matching',
  summary: 'Asked for a candidate summary',
  apply: 'Applied to a job',
};

/** @param {string} action */
function fromRequest(action) {
  const [method, path] = action.replace(/^http\./, '').split(' ');
  const segments = (path || '')
    .split('/')
    .filter(Boolean)
    .filter((s) => s !== 'api' && s !== 'v1');
  const last = segments[segments.length - 1] || '';
  if (/** @type {any} */ (SPECIAL)[last]) return /** @type {any} */ (SPECIAL)[last];
  const noun = segments.filter((s) => !s.startsWith(':'))[0] || 'item';
  const singular = noun.replace(/ies$/, 'y').replace(/s$/, '');
  const article = /^[aeiou]/.test(singular) ? 'an' : 'a';
  return `${/** @type {any} */ (VERB)[method] ?? 'Changed'} ${article} ${word(singular)}`;
}

/** @type {Record<string, (m: any) => string>} */
const KNOWN = {
  'member.invited': (m) => `Invited ${m.email ?? 'someone'}${m.role ? ` as ${word(m.role)}` : ''}`,
  'member.removed': () => 'Removed a member',
  'member.role_changed': (m) => `Changed a member's role${m.role ? ` to ${word(m.role)}` : ''}`,
  'org.settings_updated': () => 'Changed the organization settings',
  'invite.accepted': () => 'Accepted an invitation',
  'invite.declined': () => 'Declined an invitation',
  'invite.cancelled': () => 'Cancelled an invitation',
  'invite.withdrawn': (m) =>
    `Withdrew ${m.count ?? 'some'} pending invitation${m.count === 1 ? '' : 's'}`,
  'job.status_changed': (m) =>
    `Changed a job${m.from ? ` from ${word(m.from)}` : ''}${m.to ? ` to ${word(m.to)}` : ''}`,
  'application.status_changed': (m) =>
    `Moved an application${m.from ? ` from ${word(m.from)}` : ''}${m.to ? ` to ${word(m.to)}` : ''}`,
  'application.withdrawn': () => 'An applicant withdrew their application',
  'candidate.list_viewed': () => 'Looked at the candidates for a job',
  'candidate.viewed': () => 'Opened a candidate',
  'candidate.searched': () => 'Searched candidates',
  'resume.deleted': () => 'Deleted a resume',
  'auth.login': () => 'Signed in',
  'auth.signup': () => 'Created an account',
  'auth.password_changed': () => 'Changed their password',
  'auth.email_changed': () => 'Changed their sign-in email',
  'auth.email_change_requested': () => 'Asked to change their sign-in email',
  'auth.logout_everywhere': () => 'Signed out everywhere',
  'account.exported': () => 'Exported their data',
  'account.deleted': () => 'Deleted their account',
};

/**
 * @param {{ action: string, metadata?: any }} entry
 * @returns {{ text: string }}
 */
export function describeEntry(entry) {
  const action = String(entry.action ?? '');
  const meta = entry.metadata && typeof entry.metadata === 'object' ? entry.metadata : {};
  if (action.startsWith('http.')) return { text: fromRequest(action) };
  const known = KNOWN[action];
  if (known) return { text: known(meta) };
  // An action nobody described: its name and details, in words (never JSON).
  const details = Object.entries(meta)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${word(k)} ${word(v)}`)
    .join(', ');
  return { text: `${word(action)}${details ? ` (${details})` : ''}` };
}
