// node scripts/openapi.js [--write]   prints the generated OpenAPI document, or writes docs/openapi.json (the committed copy the drift test compares).
for (const k of ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[k] = process.env[k] || 'openapi-placeholder-value-0000';
const fs = require('node:fs');
const path = require('node:path');
const doc = `${JSON.stringify(require('../src/openapi/build').build(), null, 2)}\n`;
if (process.argv.includes('--write')) {
  fs.writeFileSync(path.join(__dirname, '../../docs/openapi.json'), doc);
  console.log('wrote docs/openapi.json');
} else process.stdout.write(doc);
process.exit(0);
