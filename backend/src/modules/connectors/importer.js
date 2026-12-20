// The import pipeline shared by every connector: source rows -> mapping -> validation report -> (dry run | commit).
// DRY RUN is the default and writes nothing; `commit: true` hands each VALID record to `sink(record)` (the caller's repository
// call, which carries the tenant). Invalid rows are never passed to the sink and never stop the valid ones. Duplicates inside the
// file (by `uniqueBy`) are reported, and only the first is kept.
const { mapRow, missingColumns } = require('./mapping');

/**
 * @param {{ header: any, rows: any, mapping: any, uniqueBy: any, commit?: any, sink: any, maxErrorsListed?: any }} param0
 */
async function runImport({ header, rows, mapping, uniqueBy, commit = false, sink, maxErrorsListed = 100 }) {
  /** @type {any} */
  const report = { rows: rows.length, valid: 0, invalid: 0, duplicates: 0, committed: 0, dryRun: !commit, missingColumns: missingColumns(header, mapping), errors: [], wouldCreate: [] };
  if (report.missingColumns.length) {
    report.invalid = rows.length; // nothing can be mapped without the columns
    return report;
  }
  const seen = new Set();
  for (const row of rows) {
    const { record, errors } = mapRow(row.values, mapping);
    if (row.extraCells) errors.push({ field: '(row)', problem: `${row.extraCells} more cells than the header has` });
    if (errors.length) {
      report.invalid += 1;
      if (report.errors.length < maxErrorsListed) report.errors.push({ line: row.line, problems: errors });
      continue;
    }
    if (uniqueBy) {
      const key = String(/** @type {any} */ (record)[uniqueBy]).toLowerCase();
      if (seen.has(key)) { report.duplicates += 1; report.invalid += 1; if (report.errors.length < maxErrorsListed) report.errors.push({ line: row.line, problems: [{ field: uniqueBy, problem: `duplicate of an earlier row (${/** @type {any} */ (record)[uniqueBy]})` }] }); continue; }
      seen.add(key);
    }
    report.valid += 1;
    if (commit) {
      if (typeof sink !== 'function') throw new Error('commit needs a sink');
      await sink(record);
      report.committed += 1;
    } else if (report.wouldCreate.length < 20) report.wouldCreate.push(record);
  }
  return report;
}

module.exports = { runImport };
