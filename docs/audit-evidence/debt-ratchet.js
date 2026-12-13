const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const DEBT_PATH = 'docs/TECHNICAL_DEBT.md';

function readDebtState(markdown) {
  const paidDownHeading = markdown.search(/^## Paid down\s*$/m);
  if (paidDownHeading < 0) throw new Error('Technical debt register is missing the "## Paid down" history section');

  const entries = markdown.slice(0, paidDownHeading);
  const history = markdown.slice(paidDownHeading);
  const paidDownIds = new Set([...history.matchAll(/\b(TD-\d+)\b/g)].map((match) => match[1]));
  const listedIds = new Set([...entries.matchAll(/^\|\s*(TD-\d+)\s*\|(.+)$/gm)].map((match) => match[1]));
  const explicitlyPaidDown = new Set(
    [...entries.matchAll(/^\|\s*(TD-\d+)\s*\|([^|\n]*(?:\|[^|\n]*)*)$/gm)]
      .filter((match) => /\bpaid down\b/i.test(match[2]))
      .map((match) => match[1])
  );
  for (const id of explicitlyPaidDown) paidDownIds.add(id);

  const activeIds = new Set([...listedIds].filter((id) => !paidDownIds.has(id)));
  return { activeIds, paidDownIds };
}

function compareDebtRegisters(previousMarkdown, currentMarkdown) {
  const previous = readDebtState(previousMarkdown);
  const current = readDebtState(currentMarkdown);
  return {
    previousCount: previous.activeIds.size,
    currentCount: current.activeIds.size,
    added: [...current.activeIds].filter((id) => !previous.activeIds.has(id)).sort(),
    removedWithoutPaidDownRecord: [...previous.activeIds]
      .filter((id) => !current.activeIds.has(id) && !current.paidDownIds.has(id))
      .sort(),
  };
}

function assertDebtRatchet(previousMarkdown, currentMarkdown) {
  const result = compareDebtRegisters(previousMarkdown, currentMarkdown);
  const failures = [];
  if (result.added.length) failures.push(`new active debt IDs: ${result.added.join(', ')}`);
  if (result.removedWithoutPaidDownRecord.length) {
    failures.push(`removed debt IDs without a Paid down record: ${result.removedWithoutPaidDownRecord.join(', ')}`);
  }
  if (failures.length) throw new Error(failures.join('\n'));
  return result;
}

function run(baseSha) {
  if (!baseSha || /^0+$/.test(baseSha)) {
    throw new Error('Provide a previous commit SHA as an argument or DEBT_RATCHET_BASE');
  }
  const previousMarkdown = execFileSync('git', ['show', `${baseSha}:${DEBT_PATH}`], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const currentMarkdown = fs.readFileSync(path.join(ROOT, DEBT_PATH), 'utf8');
  const result = assertDebtRatchet(previousMarkdown, currentMarkdown);
  console.log(`Debt ratchet passed: ${result.currentCount} active entries; no new debt IDs.`);
}

if (require.main === module) {
  try {
    run(process.argv[2] || process.env.DEBT_RATCHET_BASE);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { readDebtState, compareDebtRegisters, assertDebtRatchet };
