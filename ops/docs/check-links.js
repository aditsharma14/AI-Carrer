#!/usr/bin/env node
// Finds relative links in the repository's Markdown files that point at a file or folder that does not exist.
//   node ops/docs/check-links.js [root]      exit 1 and a list when a link is broken
// Checked: [text](path), [text](path#anchor) (the path only; anchors are not checked), <img src> is not looked at. Not checked:
// http(s) and mailto links, links inside fenced code blocks and inline code, and links from files under node_modules, .git, build output.
const fs = require('node:fs');
const path = require('node:path');

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'playwright-report', 'test-results', 'test-results-browser', '.venv', '__pycache__', '.mypy_cache', '.ruff_cache']);

function markdownFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) markdownFiles(full, out);
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

function stripCode(text) {
  return text.replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, ' ')).replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
}

function findBrokenLinks(root) {
  const broken = [];
  for (const file of markdownFiles(root)) {
    const text = stripCode(fs.readFileSync(file, 'utf8'));
    for (const m of text.matchAll(/\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      let target = m[1];
      if (/^(https?:|mailto:|tel:|#)/i.test(target)) continue;
      target = decodeURIComponent(target.split('#')[0].split('?')[0]);
      if (!target) continue;
      const resolved = target.startsWith('/') ? path.join(root, target) : path.resolve(path.dirname(file), target);
      if (!fs.existsSync(resolved)) broken.push({ file: path.relative(root, file).replace(/\\/g, '/'), line: text.slice(0, m.index).split('\n').length, link: m[1] });
    }
  }
  return broken;
}

module.exports = { findBrokenLinks, markdownFiles };

if (require.main === module) {
  const root = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
  const broken = findBrokenLinks(root);
  if (broken.length) {
    console.error(`${broken.length} broken link(s):`);
    for (const b of broken) console.error(`  ${b.file}:${b.line}  ${b.link}`);
    process.exit(1);
  }
  console.log(`ok: every relative link in ${markdownFiles(root).length} Markdown files points at something that exists`);
}
