const UploadedFile = require('./uploadedFile.model');

module.exports = {
  // Takes part in a transaction when given { session } (lib/transaction.js).
  /**
   * @param {any} orgId
   * @param {{ ownerUserId?: any, mimetype?: any, size?: any, data?: string | any[] }} param1
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  async create(orgId, { ownerUserId, mimetype, size, data }, { session } = {}) {
    const [file] = await UploadedFile.create([{ orgId, ownerUserId, mimetype, size, data }], { session });
    return file;
  },

  /**
   * @param {any} orgId
   * @param {any} fileId
   */
  findByIdScoped(orgId, fileId) {
    return UploadedFile.findOne({ _id: fileId, orgId });
  },

  /**
   * @param {any} orgId
   * @param {any} fileId
   */
  deleteById(orgId, fileId) {
    return UploadedFile.deleteOne({ _id: fileId, orgId });
  },
};
