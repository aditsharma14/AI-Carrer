// Production refuses to boot with a JWT secret anyone could guess (SEC-01).
//
// Before this, only the PRESENCE of JWT_ACCESS_SECRET / JWT_REFRESH_SECRET was
// checked, so a deployment copied from the example file (`change-me-access`) or
// the compose defaults would start and sign tokens with a publicly known key.
//
// What is rejected, and why:
//   - shorter than MIN_SECRET_LENGTH: HS256 keys should carry at least 256 bits;
//     32 characters of random text is the practical floor;
//   - the access and refresh secrets being identical: a leaked access-token key
//     would then also forge refresh tokens, which are the long-lived credential;
//   - an obvious placeholder (change-me, dev-only, example, your-..., todo...):
//     these are the values shipped in this repository's own examples.
// This is a guard against mistakes, not a measure of entropy: it cannot tell a
// random 32-character string from a memorable one.

const MIN_SECRET_LENGTH = 32;
const PLACEHOLDER_PATTERN = /change-?me|dev-?only|placeholder|example|your[-_]|todo|replace-?me|insecure|not-?a-?secret/i;

/**
 * @param {string} name
 * @param {string | any[]} value
 */
function problemsWith(name, value) {
  const problems = [];
  if (typeof value !== 'string' || value.length < MIN_SECRET_LENGTH) {
    problems.push(`${name} must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  if (typeof value === 'string' && PLACEHOLDER_PATTERN.test(value)) {
    problems.push(`${name} looks like a placeholder value`);
  }
  return problems;
}

/**
 * @param {{ accessSecret: any, refreshSecret: any }} param0
 */
function productionSecretProblems({ accessSecret, refreshSecret }) {
  const problems = [...problemsWith('JWT_ACCESS_SECRET', accessSecret), ...problemsWith('JWT_REFRESH_SECRET', refreshSecret)];
  if (accessSecret && accessSecret === refreshSecret) {
    problems.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
  }
  return problems;
}

// Throws with every problem at once, so an operator fixes them in one deploy.
// The message never includes the secret values.
/**
 * @param {{ accessSecret: any; refreshSecret: any; }} secrets
 */
function assertProductionSecrets(secrets) {
  const problems = productionSecretProblems(secrets);
  if (problems.length > 0) {
    throw new Error(
      `Refusing to start in production with weak JWT secrets: ${problems.join('; ')}. ` +
        'Generate each with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"'
    );
  }
}

module.exports = { assertProductionSecrets, productionSecretProblems, MIN_SECRET_LENGTH };
