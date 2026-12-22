// node docs/audit/round-2/raw/run-injection.js  (run from backend/)
const path=require('path');
const {scanForInjection}=require(path.resolve('src/ai/security/injectionGuard.js'));
const s=require(path.resolve('../docs/audit/round-2/raw/injection-sets.json'));
let det=0,fp=0;
console.log('ATTACKS');
for(const a of s.attacks){const r=scanForInjection(a.text);if(r.suspicious)det++;console.log(a.id,a.lang,a.kind,r.suspicious?'DETECTED':'MISSED',r.rules.join(','));}
console.log('BENIGN');
for(const b of s.benign){const r=scanForInjection(b.text);if(r.suspicious)fp++;console.log(b.id,r.suspicious?'FALSE-POSITIVE':'ok',r.rules.join(','));}
console.log(`detected ${det}/30, false positives ${fp}/30`);
