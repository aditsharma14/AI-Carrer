// E1: the real-model slot, one command: `npm run eval:real-models` (repository root).
// It runs the real-model eval (backend `npm run eval:real`) and the real-model Python tests (`pytest -m real`) and appends one dated
// section to docs/REAL_MODEL_RESULTS.md. It reads keys from the ENVIRONMENT only. With no key it runs nothing, writes nothing, and says
// so: this file never fabricates a result. The numbers in that document exist only after the owner runs it with a key.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const DOC = path.join(ROOT, 'docs/REAL_MODEL_RESULTS.md');

function plan(env) {
  const chat = env.GROQ_API_KEY ? 'groq' : env.HF_TOKEN ? 'huggingface' : null;
  const embedding = env.HF_TOKEN ? 'huggingface' : env.OLLAMA_BASE_URL ? 'ollama' : null;
  if (!chat && !embedding) return { runnable: false, reason: 'no GROQ_API_KEY, HF_TOKEN or OLLAMA_BASE_URL in the environment', chat, embedding, steps: [] };
  return {
    runnable: true, chat, embedding,
    steps: [
      { name: 'node eval (parse, retrieval, RAG)', cwd: 'backend', cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'eval:real'] },
      { name: 'python tests marked real', cwd: 'ai_service', cmd: process.platform === 'win32' ? 'python' : 'python3', args: ['-m', 'pytest', '-m', 'real', '-q'] },
    ],
  };
}

const defaultExec = (step) => {
  const r = spawnSync(step.cmd, step.args, { cwd: path.join(ROOT, step.cwd), encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 32 * 1024 * 1024, env: process.env });
  return { status: r.status, output: `${r.stdout || ''}${r.stderr || ''}` };
};

function section({ date, chat, embedding, results }) {
  const lines = [`## Run ${date}`, '', `Chat provider: ${chat || 'none'}. Embedding provider: ${embedding || 'none'}. Models are those the environment selects (AI_MODEL, EMBEDDING_MODEL).`, ''];
  for (const r of results) {
    lines.push(`### ${r.name}`, '', `Exit status: ${r.status}`, '', '```', r.output.trim().split('\n').slice(-40).join('\n'), '```', '');
  }
  lines.push('Not measured: anything these suites do not assert; a single run on one day is one sample, not a rate.', '');
  return lines.join('\n');
}

function run({ env = process.env, exec = defaultExec, now = () => new Date(), write = (text) => fs.appendFileSync(DOC, text) } = {}) {
  const p = plan(env);
  if (!p.runnable) return { executed: false, message: `eval:real-models NOT EXECUTED: ${p.reason}. Nothing was written to docs/REAL_MODEL_RESULTS.md.` };
  const results = p.steps.map((step) => ({ name: step.name, ...exec(step) }));
  write(`\n${section({ date: now().toISOString().slice(0, 10), chat: p.chat, embedding: p.embedding, results })}`);
  return { executed: true, message: `wrote a section to docs/REAL_MODEL_RESULTS.md (${results.map((r) => `${r.name}: exit ${r.status}`).join('; ')})`, failed: results.some((r) => r.status !== 0) };
}

module.exports = { plan, run, section };

if (require.main === module) {
  const out = run();
  console.log(out.message);
  process.exit(out.failed ? 1 : 0);
}
