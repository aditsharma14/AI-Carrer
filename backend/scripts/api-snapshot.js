// S4: the public API surface (every METHOD and path the router answers). `node scripts/api-snapshot.js --write` records it in
// test/fixtures/apiSurface.json; test/apiSurface.test.js fails when a recorded route disappears (a breaking change that needs the
// deprecation process in docs/API_EVOLUTION.md) and when a route is added without updating the record (so a new public route is reviewed).
for (const k of ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[k] = process.env[k] || 'snapshot-placeholder';
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', 'test', 'fixtures', 'apiSurface.json');

function surface(router = require('../src/routes')) {
  const found = new Set();
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) for (const method of Object.keys(layer.route.methods)) found.add(`${method.toUpperCase()} ${layer.route.path}`);
      else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(router.stack);
  return [...found].sort();
}

if (require.main === module) {
  const routes = surface();
  if (process.argv.includes('--write')) {
    fs.writeFileSync(FILE, `${JSON.stringify({ note: 'written by scripts/api-snapshot.js --write; see docs/API_EVOLUTION.md', routes }, null, 2)}\n`);
    console.log(`recorded ${routes.length} routes`);
  } else console.log(routes.join('\n'));
  process.exit(0);
}
module.exports = { surface, FILE };
