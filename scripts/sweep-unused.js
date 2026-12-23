const fs = require('fs');
const path = require('path');
// Lists (1) every backend route no screen of the web app calls and (2) every exported function of a backend service/repository/lib
// and every frontend hook/api function that nothing else in the code base refers to, split into "no caller at all" and "tests only".
// A heuristic by text, like scripts route-coverage: a name used in another file counts as a caller. Output is saved in
// docs/evidence/product-gaps/ and the decisions are in docs/UNUSED_CODE_SWEEP.md. Run: node scripts/sweep-unused.js

function routes(){

const spec=JSON.parse(fs.readFileSync('docs/openapi.json','utf8'));
const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?(e.name==='node_modules'?[]:walk(path.join(d,e.name))):[path.join(d,e.name)]);
const files=walk('frontend/src').filter(f=>/\.(js|jsx)$/.test(f)&&!/\.test\./.test(f)&&!/apiTypes/.test(f));
const src=files.map(f=>fs.readFileSync(f,'utf8')).join('\n');
const calls=[...src.matchAll(/axiosClient\s*\.\s*(get|post|put|patch|delete)\(\s*([`'"])([^`'"]*)\2/g)].map(m=>[m[1],m[3]]);
const norm=p=>p.replace(/\$\{[^}]*\}/g,'{}').replace(/\{[^}]*\}/g,'{}').replace(/\?.*$/,'');
const have=new Set(calls.map(([m,p])=>m+' '+norm(p)));
const out=[];
for(const [p,ops] of Object.entries(spec.paths)) for(const m of Object.keys(ops)){ if(!['get','post','put','patch','delete'].includes(m)) continue; const key=m+' '+norm(p); if(!have.has(key)) out.push(m.toUpperCase()+' '+p+'  :: '+(ops[m].summary||'')); }
return { lines: out, total: Object.values(spec.paths).reduce((n,o)=>n+Object.keys(o).length,0) };

}

function functions(){

const walk2=d=>fs.existsSync(d)?fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?(['node_modules','coverage','dist'].includes(e.name)?[]:walk2(path.join(d,e.name))):[path.join(d,e.name)]):[];
const isTest=f=>/\.test\.|[\\/]test[\\/]|[\\/]eval[\\/]/.test(f);
function names(file){
  const s=fs.readFileSync(file,'utf8'); const out=new Set();
  // module.exports = { a, b, c } or module.exports = { a: ..., }
  const m=s.match(/module\.exports\s*=\s*\{([\s\S]*?)\n?\};?\s*$/m);
  if(m){ for(const part of m[1].split(/,\s*\n|,(?![^(]*\))/)){ const k=part.trim().match(/^(?:async\s+)?([A-Za-z_$][\w$]*)/); if(k&&!/^(require|function)$/.test(k[1])) out.add(k[1]); } }
  // object-literal methods "  name(" / "  async name(" at 2-space indent
  for(const x of s.matchAll(/^  (?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/gm)) out.add(x[1]);
  for(const x of s.matchAll(/^export\s+(?:async\s+)?(?:function|const)\s+([A-Za-z_$][\w$]*)/gm)) out.add(x[1]);
  for(const x of s.matchAll(/^  ([A-Za-z_$][\w$]*):\s*(?:async\s*)?\(/gm)) out.add(x[1]);
  return [...out].filter(n=>!n.startsWith('$')&&n!=='setDefaultsOnInsert'&&!['if','for','while','switch','catch','return','constructor','function'].includes(n));
}
function sweep(label,dirs,filter,readAlso=[]){
  const files=dirs.concat(readAlso).flatMap(walk2).filter(f=>/\.(js|jsx)$/.test(f));
  const prod=files.filter(f=>!isTest(f)&&dirs.some(d=>f.replace(/\\/g,'/').startsWith(d))); const all=files;
  const texts=new Map(all.map(f=>[f,fs.readFileSync(f,'utf8')]));
  const res=[];
  for(const f of prod.filter(filter)){
    for(const n of names(f)){
      const re=new RegExp('\\b'+n.replace(/\$/g,'\\$')+'\\b','g');
      let other=0,otherTest=0,own=0;
      for(const [g,t] of texts){ const c=(t.match(re)||[]).length; if(!c) continue; if(g===f) own=c; else if(isTest(g)) otherTest+=c; else other+=c; }
      const prodUse=other+(own>2?1:0); const testUse=otherTest;
      if(prodUse===0) res.push(`${label} ${path.relative('.',f).replace(/\\/g,'/')} :: ${n}${testUse?'  (tests only: '+testUse+')':'  (no test either)'}`);
    }
  }
  return res;
}
const be=sweep('BE',['backend/src'],f=>/\.(repository|service)\.js$|[\\/]lib[\\/]/.test(f),['backend/test','backend/scripts','ops','e2e/tests']);
const fe=sweep('FE',['frontend/src'],f=>/[\\/](hooks|api)\.js$/.test(f));
return { be, fe };

}

const r = routes();
console.log('ROUTES with no caller in the web app (' + r.lines.length + ' of ' + r.total + ')');
console.log(r.lines.join('\n'));
const f = functions();
const none = (l) => l.filter((x) => x.includes('(no test either)'));
const testsOnly = (l) => l.filter((x) => !x.includes('(no test either)'));
console.log('\nFUNCTIONS with no caller anywhere (' + (none(f.be).length + none(f.fe).length) + ')');
console.log(none(f.be.concat(f.fe)).map((x) => x.replace('  (no test either)', '')).join('\n'));
console.log('\nFUNCTIONS called by tests only (' + (testsOnly(f.be).length + testsOnly(f.fe).length) + ')');
console.log(testsOnly(f.be.concat(f.fe)).map((x) => x.replace(/\s+\(tests only: \d+\)/, '')).join('\n'));
