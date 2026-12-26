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

// Account emails. The link carries the token in the URL fragment (after #), which a browser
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

// The mail a new account gets while real email is connected (ADR 0047). The link is a password-choice link: opening it proves the mailbox AND
// lets the owner choose the password, so a password typed by whoever filled in the form never survives the confirmation.
/**
 * @param {{ name?: string, link: string, hours: number }} param0
 */
function confirmAddress({ name, link, hours }) {
  const who = oneLine(name || 'there');
  return {
    subject: 'Confirm your email address',
    text:
      `Hi ${who},\n\nConfirm that this is your email address and choose your password by opening this link (valid for ${hours} hours, single use). You cannot sign in before you do:\n${link}\n\n` +
      'If you did not create an account, ignore this email; nothing can be opened with it.',
    html:
      `<p>Hi ${escapeHtml(who)},</p><p><a href="${escapeHtml(link)}">Confirm your email address and choose your password</a> (valid for ${hours} hours, single use). You cannot sign in before you do.</p>` +
      '<p style="color:#666">If you did not create an account, ignore this email; nothing can be opened with it.</p>',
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

/**
 * Sent to the owner of an address when someone typed it into the sign-up form. The form answers the same for every address, so this
 * message is how the owner finds out.
 * @param {{ name?: string, signInLink: string, resetLink: string }} param0
 */
function alreadyRegistered({ name, signInLink, resetLink }) {
  const who = oneLine(name || 'there');
  return {
    subject: 'You already have an account',
    text: `Hi ${who},\n\nSomeone, probably you, tried to create an account with this email address, and you already have an account. Nothing was changed.\n\nSign in: ${signInLink}\nForgot the password: ${resetLink}\n\nIf it was not you, you can ignore this message.`,
    html: `<p>Hi ${escapeHtml(who)},</p><p>Someone, probably you, tried to create an account with this email address, and you already have an account. Nothing was changed.</p><p><a href="${escapeHtml(signInLink)}">Sign in</a> or <a href="${escapeHtml(resetLink)}">reset the password</a>. If it was not you, you can ignore this message.</p>`,
  };
}

/**
 * @param {{ name: any, link: any, hours: any }} param0
 */
function emailChangeConfirm({ name, link, hours }) {
  const who = oneLine(name || 'there');
  return {
    subject: 'Confirm your new email address',
    text:
      `Hi ${who},\n\nSomeone asked to use this address as the sign-in email of an account. To confirm it is you, open this link (valid for ${hours} hours, single use):\n${link}\n\n` +
      'Until you do, nothing changes. If you did not ask for this, ignore this email.',
    html:
      `<p>Hi ${escapeHtml(who)},</p><p>Someone asked to use this address as the sign-in email of an account. <a href="${escapeHtml(link)}">Confirm that it is you</a> (valid for ${hours} hours, single use).</p>` +
      '<p style="color:#666">Until you do, nothing changes. If you did not ask for this, ignore this email.</p>',
  };
}

/**
 * Sent to the OLD address, so the person who loses it hears about it.
 * @param {{ name: any, newEmail: any }} param0
 */
function emailChanged({ name, newEmail }) {
  const who = oneLine(name || 'there');
  const to = oneLine(newEmail);
  return {
    subject: 'Your email address was changed',
    text: `Hi ${who},\n\nThe sign-in email of your account was changed to ${to} and every device was signed out. If this was not you, contact support now.`,
    html: `<p>Hi ${escapeHtml(who)},</p><p>The sign-in email of your account was changed to <strong>${escapeHtml(to)}</strong> and every device was signed out. If this was not you, contact support now.</p>`,
  };
}

module.exports = { orgInvite, orgInviteSignup, verifyEmail, confirmAddress, passwordReset, passwordChanged, alreadyRegistered, emailChangeConfirm, emailChanged, escapeHtml };
