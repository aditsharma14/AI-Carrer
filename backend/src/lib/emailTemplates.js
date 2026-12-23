// Email content. Everything interpolated into HTML goes through escapeHtml:
// an organization name or a person's name is typed by a user, and without
// escaping it a name like `<img src=x onerror=...>` would be injected into an
// email sent from OUR address, which is a phishing vector.
const escapeHtml = (/** @type {string} */ value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Header values must never contain line breaks (header injection).
const oneLine = (/** @type {string} */ value) => String(value).replace(/[\r\n]+/g, ' ').trim();

const ROLE_LABELS = {
  org_admin: 'an administrator',
  recruiter: 'a recruiter',
  hiring_manager: 'a hiring manager',
  interviewer: 'an interviewer',
  seeker: 'a candidate',
};
const roleLabel = (/** @type {string | number} */ role) => /** @type {any} */ (ROLE_LABELS)[role] || `a ${String(role).replace(/_/g, ' ')}`;

/**
 * @param {{ inviterName: any, orgName: any, role: any, loginUrl: any }} param0
 */
function orgInvite({ inviterName, orgName, role, loginUrl }) {
  const who = oneLine(inviterName || 'A colleague');
  const org = oneLine(orgName || 'an organization');
  const as = roleLabel(role);

  return {
    subject: oneLine(`${who} invited you to join ${org}`),
    text:
      `${who} invited you to join ${org} as ${as}.\n\n` +
      `Sign in to review and accept the invitation:\n${loginUrl}\n\n` +
      'If you were not expecting this, you can ignore this email.',
    html:
      `<p><strong>${escapeHtml(who)}</strong> invited you to join <strong>${escapeHtml(org)}</strong> as ${escapeHtml(as)}.</p>` +
      `<p><a href="${escapeHtml(loginUrl)}">Sign in to review and accept the invitation</a></p>` +
      '<p style="color:#666">If you were not expecting this, you can ignore this email.</p>',
  };
}

// The invitation to an address with no account yet: a signup link whose fragment carries the single-use token (ADR 0037).
/**
 * @param {{ inviterName: any, orgName: any, role: any, link: any, days: any }} param0
 */
function orgInviteSignup({ inviterName, orgName, role, link, days }) {
  const who = oneLine(inviterName || 'A colleague');
  const org = oneLine(orgName || 'an organization');
  const as = roleLabel(role);

  return {
    subject: oneLine(`${who} invited you to join ${org}`),
    text:
      `${who} invited you to join ${org} as ${as}.\n\n` +
      `Create your account with this address to accept (the link works once and expires in ${days} days):\n${link}\n\n` +
      'If you were not expecting this, you can ignore this email.',
    html:
      `<p><strong>${escapeHtml(who)}</strong> invited you to join <strong>${escapeHtml(org)}</strong> as ${escapeHtml(as)}.</p>` +
      `<p><a href="${escapeHtml(link)}">Create your account to accept the invitation</a> (the link works once and expires in ${escapeHtml(days)} days)</p>` +
      '<p style="color:#666">If you were not expecting this, you can ignore this email.</p>',
  };
}

// Account emails (AUTH-01). The link carries the token in the URL fragment (after #), which a browser
// never sends to a server or in a Referer header, so the token does not land in an access log.
/**
 * @param {{ name: any, link: any, hours: any }} param0
 */
function verifyEmail({ name, link, hours }) {
  const who = oneLine(name || 'there');
  return {
    subject: 'Confirm your email address',
    text:
      `Hi ${who},\n\nConfirm that this is your email address by opening this link (valid for ${hours} hours, single use):\n${link}\n\n` +
      'If you did not create an account, ignore this email.',
    html:
      `<p>Hi ${escapeHtml(who)},</p><p><a href="${escapeHtml(link)}">Confirm your email address</a> (valid for ${hours} hours, single use).</p>` +
      '<p style="color:#666">If you did not create an account, ignore this email.</p>',
  };
}

/**
 * @param {{ name: any, link: any, minutes: any }} param0
 */
function passwordReset({ name, link, minutes }) {
  const who = oneLine(name || 'there');
  return {
    subject: 'Reset your password',
    text:
      `Hi ${who},\n\nUse this link to choose a new password (valid for ${minutes} minutes, single use). Using it signs you out everywhere:\n${link}\n\n` +
      'If you did not ask for this, ignore this email; your password has not changed.',
    html:
      `<p>Hi ${escapeHtml(who)},</p><p><a href="${escapeHtml(link)}">Choose a new password</a> (valid for ${minutes} minutes, single use). Using it signs you out everywhere.</p>` +
      '<p style="color:#666">If you did not ask for this, ignore this email; your password has not changed.</p>',
  };
}

/**
 * @param {{ name: any }} param0
 */
function passwordChanged({ name }) {
  const who = oneLine(name || 'there');
  return {
    subject: 'Your password was changed',
    text: `Hi ${who},\n\nYour password was just changed and every device was signed out. If this was not you, reset your password now and contact support.`,
    html: `<p>Hi ${escapeHtml(who)},</p><p>Your password was just changed and every device was signed out. If this was not you, reset your password now and contact support.</p>`,
  };
}

module.exports = { orgInvite, orgInviteSignup, verifyEmail, passwordReset, passwordChanged, escapeHtml };
