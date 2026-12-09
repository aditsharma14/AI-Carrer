// npm run eval:real -> real-model slot (task 5). Reads keys from the ENVIRONMENT only.
// Skips cleanly (exit 0) without keys. With keys, runs the parse and retrieval evals (eval/run.js) and
// the RAG eval (eval/rag-eval.js) against the real provider, then writes a dated JSON summary.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const chat = process.env.GROQ_API_KEY ? 'groq' : process.env.HF_TOKEN ? 'huggingface' : null;
const embedding = process.env.HF_TOKEN ? 'huggingface' : process.env.OLLAMA_BASE_URL ? 'ollama' : null;
if (!chat && !embedding) {
  console.log('eval:real SKIPPED: set GROQ_API_KEY and/or HF_TOKEN (or OLLAMA_BASE_URL) in the environment. NOT EXECUTED.');
  process.exit(0);
}
const date = new Date().toISOString().slice(0, 10);
const outDir = path.join(__dirname, 'results', 'real');
fs.mkdirSync(outDir, { recursive: true });
const run = (args, env = {}) => spawnSync(process.execPath, args, { stdio: 'inherit', cwd: path.join(__dirname, '..'), env: { ...process.env, ...env } }).status;

const summary = { date, chat, embedding, steps: {} };
const suites = [chat ? 'parse' : null, embedding ? 'retrieval' : null].filter(Boolean).join(',');
summary.steps.run = run(['eval/run.js', '--provider', chat || 'stub', '--embedding', embedding || 'stub', '--suites', suites]);
if (embedding) summary.steps.rag = run(['eval/rag-eval.js', path.join(outDir, `rag-${date}-${embedding}.json`)], { EMBEDDING_PROVIDER: embedding });
fs.writeFileSync(path.join(outDir, `real-${date}.json`), JSON.stringify(summary, null, 2));
console.log(`wrote eval/results/real/real-${date}.json (exit codes per step above; detailed results are in eval/results)`);
