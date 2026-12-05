#!/usr/bin/env node
// Offline prompt A/B for the resume parser (evaluation lab, ai_service/notebooks/04).
//
// Parses the synthetic resumes of eval/data twice, once with each prompt version, through the SAME
// pipeline the product uses (injection redaction, the model call, skill grounding), and writes
// per-resume skill counts for each arm so the lab can compare them with confidence intervals.
//
//   node scripts/prompt-ab.js --out ../ai_service/data/ab.json [--limit 20]
//   AI_PROVIDER=groq GROQ_API_KEY=... node scripts/prompt-ab.js --out ...     (a real model: a manual step)
//
// WITH THE STUB the model call is a keyword heuristic that ignores the prompt, so the two arms are
// identical by construction. Only a real provider says anything about prompt quality.
// The match suite is not A/B-tested: its ranking comes from embeddings and uses no prompt (a prompt
// only writes the one-sentence explanation of a match).
const fs = require('node:fs');
const path = require('node:path');

process.env.MONGODB_URI ||= 'mongodb://prompt-ab.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'prompt-ab';
process.env.JWT_REFRESH_SECRET ||= 'prompt-ab';
process.env.LOG_LEVEL ||= 'error';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);

async function main() {
  const env = require('../src/config/env');
  const { structureResumeDetailed } = require('../src/ai/services/resumeParser.service');
  const buildV2 = require('../src/ai/prompts/resumeParser.v2');
  const buildV1 = require('../eval/prompts/resumeParser.v1');
  const m = require('../eval/lib/metrics');
  const { SCHEMAS } = require('../src/ai/schemas');
  SCHEMAS['resumeParser.v1'] ||= SCHEMAS['resumeParser.v2']; // the archived version asked for the same JSON shape

  const resumes = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eval', 'data', 'resumes.json'), 'utf8'));
  const used = args.limit ? resumes.slice(0, Number(args.limit)) : resumes;
  const arms = {
    'resumeParser.v1': { version: 'resumeParser.v1', build: buildV1 },
    'resumeParser.v2': { version: 'resumeParser.v2', build: buildV2 },
  };

  const out = { meta: { provider: env.ai.provider, chatModel: env.ai.provider === 'stub' ? 'stub' : env.ai.modelFor(env.ai.provider), resumes: used.length, date: new Date().toISOString().slice(0, 10) }, arms: {} };
  for (const [name, prompt] of Object.entries(arms)) {
    out.arms[name] = [];
    for (const resume of used) {
      let skills = [];
      let error = null;
      try {
        skills = (await structureResumeDetailed(resume.text, { prompt })).structuredData.skills;
      } catch (err) {
        error = err.code || err.name || 'error'; // counts as "found nothing", as in the eval suite
      }
      out.arms[name].push({ id: resume.id, ...m.skillCounts(skills, resume.gold.skills, resume.gold.hardNegatives), error });
    }
  }
  fs.writeFileSync(args.out, `${JSON.stringify(out)}\n`);
  process.stderr.write(`wrote ${args.out} (${used.length} resumes, provider ${out.meta.provider})\n`);
  process.exit(0); // the app's Redis client would otherwise keep the process alive
}

main().catch((err) => {
  process.stderr.write(`prompt-ab: ${err.message}\n`);
  process.exit(1);
});
