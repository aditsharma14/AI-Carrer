const c = require('./wire-capture.json');
const PII = { name: 'Priya Natarajan', first: 'Priya', email: 'priya.natarajan@example.org', phone: '7700 900123', phone2: '555-0187', street: 'Elm Grove', post: 'LS6 2AB', link: 'priya-natarajan-synth', gh: 'priyanat', dob: '14 March 1994', grad: '2016', years: '2017', employer: 'Northwind', school: 'University of Leeds', jobEmail: 'hiring@example.org' };
const rows = [];
for (const x of c) {
  const s = JSON.stringify(x.body);
  const hit = Object.entries(PII).filter(([, v]) => s.includes(v)).map(([k]) => k);
  const m = (s.match(/\[(NAME|EMAIL|URL|PHONE|ADDRESS|YEAR)\]/g) || []);
  rows.push({ phase: x.phase, url: x.url, bytes: s.length, leaked: hit.join(','), placeholders: [...new Set(m)].join(' ') });
}
console.table(rows);
require('fs').writeFileSync('wire-analysis.json', JSON.stringify(rows, null, 1));
