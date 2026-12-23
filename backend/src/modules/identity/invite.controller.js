const orgInviteService = require('./orgInvite.service');

// Administrator side: invite, see what is pending, cancel.
/**
 * @param {any} req
 * @param {any} res
 */
async function inviteMember(req, res) {
  await orgInviteService.invite(req.tenant.id, req.user.id, req.body);
  // One answer for an address with an account, one without and a current member (AUTH-02).
  res.status(201).json({ message: 'Invitation processed. The address is invited, unless the person already belongs to this organization.' });
}

/**
 * @param {any} req
 * @param {any} res
 */
async function listPending(req, res) {
  res.status(200).json({ items: await orgInviteService.listPending(req.tenant.id) });
}

/**
 * @param {any} req
 * @param {any} res
 */
async function cancel(req, res) {
  await orgInviteService.cancel(req.tenant.id, req.user.id, req.params.inviteId);
  res.status(204).send();
}

// The invited person's side: their own invitations only.
/**
 * @param {any} req
 * @param {any} res
 */
async function listMine(req, res) {
  res.status(200).json(await orgInviteService.listMine(req.user.id));
}

/**
 * @param {any} req
 * @param {any} res
 */
async function accept(req, res) {
  res.status(200).json(await orgInviteService.accept(req.user.id, req.params.inviteId));
}

/**
 * @param {any} req
 * @param {any} res
 */
async function decline(req, res) {
  await orgInviteService.decline(req.user.id, req.params.inviteId);
  res.status(204).send();
}

module.exports = { inviteMember, listPending, cancel, listMine, accept, decline };
