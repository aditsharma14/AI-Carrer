const auditService = require('./audit.service');

/**
 * @param {{ tenant: { id: any; }; query: {} | undefined; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { items: any; nextCursor: string | null; }): void; new (): any; }; }; }} res
 */
async function list(req, res) {
  const result = await auditService.list(req.tenant.id, req.query);
  res.status(200).json(result);
}

module.exports = { list };
