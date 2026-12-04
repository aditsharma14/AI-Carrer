const UploadedFile = require('./uploadedFile.model');

module.exports = {
  // Takes part in a transaction when given { session } (lib/transaction.js).
  async create(orgId, { ownerUserId, mimetype, size, data }, { session } = {}) {
    const [file] = await UploadedFile.create([{ orgId, ownerUserId, mimetype, size, data }], { session });
    return file;
  },

  findByIdScoped(orgId, fileId) {
    return UploadedFile.findOne({ _id: fileId, orgId });
  },

  deleteById(orgId, fileId) {
    return UploadedFile.deleteOne({ _id: fileId, orgId });
  },
};
