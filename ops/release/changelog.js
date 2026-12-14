#!/usr/bin/env node
// R6. Changelog from commit subjects between two refs (JavaScript, no dependencies).
//   node ops/release/changelog.js [--from <ref>] [--to <ref>] [--version <v>]
// --from defaults to the newest tag before --to (or the first commit); --to defaults to HEAD. Groups by the subject's prefix
// (feat, fix, perf, docs, test, ci, refactor, chore); anything else goes under "Other". Reverts are listed under their own heading
// so a rollback is visible in the notes. Output is Markdown on stdout. Merge commits are skipped.
const { execFileSync } = require('node:child_process');

const GROUPS = [
  ['feat', 'Features'], ['fix', 'Fixes'], ['perf', 'Performance'], ['revert', 'Reverts'], ['refactor', 'Refactoring'],
  ['test', 'Tests'], ['ci', 'CI'], ['docs', 'Documentation'], ['chore', 'Chores'],
];

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function previousTag(to, cwd) {
  try { return git(['describe', '--tags', '--abbrev=0', `${to}^`], cwd) || null; } catch { return null; }
}

function commitsBetween(from, to, cwd) {
  const range = from ? `${from}..${to}` : to;
  const raw = git(['log', '--no-merges', '--format=%H%x1f%s', range], cwd);
  return raw ? raw.split('\n').map((l) => { const [sha, subject] = l.split('\x1f'); return { sha, subject }; }) : [];
}

function groupOf(subject) {
  if (/^Revert "/.test(subject)) return 'revert';
  const m = /^(\w+)(\([^)]*\))?!?:/.exec(subject);
  return m && GROUPS.some(([k]) => k === m[1]) ? m[1] : 'other';
}

function render({ version, from, to, commits }) {
  const lines = [`## ${version || to}`, '', `Changes since ${from || 'the first commit'}: ${commits.length} commit${commits.length === 1 ? '' : 's'}.`, ''];
  for (const [key, title] of [...GROUPS, ['other', 'Other']]) {
    const inGroup = commits.filter((c) => groupOf(c.subject) === key);
    if (!inGroup.length) continue;
    lines.push(`### ${title}`, '');
    for (const c of inGroup) lines.push(`- ${c.subject.replace(/^(\w+)(\([^)]*\))?!?:\s*/, '')} (${c.sha.slice(0, 7)})`);
    lines.push('');
  }
  return lines.join('\n');
}

function changelog({ from, to = 'HEAD', version, cwd = process.cwd() } = {}) {
  const start = from === undefined ? previousTag(to, cwd) : from;
  return render({ version, from: start, to, commits: commitsBetween(start, to, cwd) });
}

module.exports = { changelog, groupOf, commitsBetween, previousTag };

if (require.main === module) {
  const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
  process.stdout.write(`${changelog({ from: arg('from'), to: arg('to'), version: arg('version') })}\n`);
}
