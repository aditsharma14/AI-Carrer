#!/usr/bin/env node
// The JSON Schema files in ai_service/contracts/ are the single source of truth for the Node <-> Python
// boundary. The API image is built from backend/ alone, so it carries a mirror in src/ai/contracts/.
// `node scripts/sync-contracts.js` refreshes the mirror; test/aiServiceContract.test.js fails if the two differ.
const fs = require('node:fs');
const path = require('node:path');

const source = path.join(__dirname, '..', '..', 'ai_service', 'contracts');
const mirror = path.join(__dirname, '..', 'src', 'ai', 'contracts');
fs.mkdirSync(mirror, { recursive: true });
for (const file of fs.readdirSync(source).filter((f) => f.endsWith('.schema.json'))) {
  fs.copyFileSync(path.join(source, file), path.join(mirror, file));
  console.log(`synced ${file}`);
}
