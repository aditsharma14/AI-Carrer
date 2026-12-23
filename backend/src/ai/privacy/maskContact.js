// Phone numbers and street addresses, together (the two files do the work: maskPhone.js and maskAddress.js). Neither can change what a
// resume is worth, and both identify a person (audit round 1, finding M5: they reached the model and the embedder untouched). They are
// masked in the same places the name is, and in every text sent to a provider that does not need them.
const { maskPhones, PHONE } = require('./maskPhone');
const { maskAddresses, ADDRESS } = require('./maskAddress');

/**
 * @param {string} text
 */
function maskContactDetails(text) {
  return maskAddresses(maskPhones(text));
}

module.exports = { maskContactDetails, maskPhones, maskAddresses, PHONE, ADDRESS };
