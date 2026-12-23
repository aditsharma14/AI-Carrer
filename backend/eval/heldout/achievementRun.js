'use strict';
// node eval/heldout/achievementRun.js : how many of the frozen achievement lines either masker changes (the JavaScript one).
const { maskResumeText, maskForProvider } = require('../../src/ai/privacy/maskAttributes');
const lines = require('./achievementLines');
let changed = 0;
for (const line of lines) {
  const a = maskResumeText(line, { enabled: true });
  const b = maskForProvider(line, { enabled: true });
  if (a !== line || b !== line) {
    changed += 1;
    console.log(`CHANGED  ${line}\n     =>  ${a}`);
  }
}
console.log(`achievement lines: ${lines.length}, changed by masking: ${changed}`);
