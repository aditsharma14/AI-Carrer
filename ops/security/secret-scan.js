// R-18. A dependency-free secret scan over every git-tracked text file: private keys, cloud and API tokens, and credentials in URLs.
// It is the gate that runs everywhere (laptop, CI); gitleaks (.github/workflows/security.yml) is the deeper scheduled scan.
// An allowlist entry is `path` or `path:pattern-name` in secret-scan-allow.json and needs a reason.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const PATTERNS = [
  ['private-key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['groq-key', /\bgsk_[A-Za-z0-9]{20,}\b/],
  ['huggingface-token', /\bhf_[A-Za-z0-9]{30,}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['url-credentials', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"`$<>{}]+:[^\s:@/'"`$<>{}]{6,}@(?!localhost|127\.0\.0\.1)[a-z0-9.-]+/i],
];

function scanText(text) {
  const hits = [];
  for (const [name, re] of PATTERNS) if (re.test(text)) hits.push(name);
  return hits;
}

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
}

function scanRepo(allow) {
  const findings = [];
  for (const file of trackedFiles()) {
    if (/\.(png|jpe?g|gif|ico|woff2?|pdf|zip|lock)$|package-lock\.json$/i.test(file)) continue;
    let text;
    try { text = fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { continue; }
    if (text.length > 2_000_000) continue;
    for (const name of scanText(text)) {
      if (allow.has(file) || allow.has(`${file}:${name}`)) continue;
      findings.push(`${file}: ${name}`);
    }
  }
  return findings;
}

module.exports = { scanText, scanRepo, PATTERNS };

if (require.main === module) {
  const allowFile = path.join(__dirname, 'secret-scan-allow.json');
  const allow = new Set((fs.existsSync(allowFile) ? JSON.parse(fs.readFileSync(allowFile, 'utf8')).allow : []).map((e) => e.path));
  const findings = scanRepo(allow);
  if (findings.length) { console.error(`secret scan FAILED (${findings.length}); values are not printed:\n  ${findings.join('\n  ')}`); process.exit(1); }
  console.log(`secret scan: ${trackedFiles().length} tracked files, 0 findings`);
}
