// R-23: architecture rules as tests. They read the source tree, so a violation fails the build the day it is written.
// Known exceptions are listed here by name, each with a reason: the list may shrink, a new entry needs a reason a reviewer accepts.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'backend/src');
const walk = (d, ext = '.js') => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__pycache__' || e.name === 'node_modules' ? [] : walk(path.join(d, e.name), ext)) : e.name.endsWith(ext) ? [path.join(d, e.name)] : []));
const rel = (f) => path.relative(SRC, f).replace(/\\/g, '/');
const area = (r) => (r.startsWith('modules/') ? r.split('/').slice(0, 2).join('/') : r.split('/')[0]);

function requires() {
  const out = [];
  for (const f of walk(SRC)) {
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) out.push({ from: rel(f), to: path.relative(SRC, path.resolve(path.dirname(f), m[1])).replace(/\\/g, '/') });
  }
  return out;
}
const isModel = (r) => /\.model(\.js)?$/.test(r);

describe('module boundaries', () => {
  const edges = requires();
  it('a module reaches another module\'s data only through its repository, never its model (identity owns account export and erasure)', () => {
    const KNOWN = ['modules/retrieval/backfill.js -> modules/resumes/resume.model', 'modules/retrieval/backfill.js -> modules/jobs/job.model']; // an admin backfill script that re-embeds every resume and job
    const found = edges.filter((e) => isModel(e.to) && area(e.from).startsWith('modules/') && area(e.to) !== area(e.from) && area(e.from) !== 'modules/identity').map((e) => `${e.from} -> ${e.to}`);
    expect(found.sort()).toEqual(KNOWN.sort());
  });
  it('the ai layer holds no model, apart from the vector store that is the embedding collection\'s adapter', () => {
    const KNOWN = ['ai/rag/mongoVectorStore.js -> modules/retrieval/embedding.model'];
    expect(edges.filter((e) => area(e.from) === 'ai' && isModel(e.to)).map((e) => `${e.from} -> ${e.to}`)).toEqual(KNOWN);
  });
  it('middleware, lib and routes never touch a model', () => {
    expect(edges.filter((e) => ['middleware', 'lib', 'routes'].includes(area(e.from)) && isModel(e.to))).toEqual([]);
  });
});

describe('repositories take the tenant first', () => {
  // Functions whose first parameter is not orgId, by design: global account data (identity), and the few cross-tenant lookups
  // (the seeker flow, sweepers, the outbox) that must not know a tenant ahead of time.
  const IDENTITY = /^modules\/identity\//;
  const KNOWN = [
    'aiJobs/aiJob.repository.js: create', 'aiJobs/aiJob.repository.js: findExpiredProcessing', 'aiJobs/aiJob.repository.js: findStaleQueued',
    'jobs/application.repository.js: findByJobAndCandidate', 'jobs/application.repository.js: existsForResume',
    // The candidate's own applications (ADR 0038): the rows are in the employer's organization, every filter holds the candidate's user id.
    'jobs/application.repository.js: listByCandidate', 'jobs/application.repository.js: findOwn', 'jobs/application.repository.js: withdraw', 'jobs/application.repository.js: reopen',
    'jobs/job.repository.js: findOpenByIdAnyOrg', 'jobs/job.repository.js: listOpenAcrossOrgs', 'jobs/job.repository.js: findSummariesAnyOrg',
    // A person's own notifications (ADR 0039): written under the organization that caused them, read as one list, every filter holds the user id.
    'notifications/notification.repository.js: listForUser', 'notifications/notification.repository.js: countUnread', 'notifications/notification.repository.js: markRead', 'notifications/notification.repository.js: markAllRead',
    'outbox/outbox.repository.js: claimDue', 'outbox/outbox.repository.js: markSent', 'outbox/outbox.repository.js: retryLater', 'outbox/outbox.repository.js: markDead', 'outbox/outbox.repository.js: countByStatus',
    'resumes/resume.repository.js: findCurrentVersionRefs', 'resumes/resume.repository.js: findVersionsForSearch',
  ];
  it('every other repository function starts with orgId', () => {
    const found = [];
    for (const f of walk(path.join(SRC, 'modules')).filter((p) => p.endsWith('.repository.js'))) {
      if (IDENTITY.test(rel(f))) continue;
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/^ {2}(?:async\s+)?(\w+)\(\s*([^,)=\s{]*)/gm)) {
        if (!/^(orgId|org|organizationId|tenantId)$/.test(m[2]) && !['if', 'for', 'while', 'switch', 'catch'].includes(m[1])) found.push(`${rel(f).replace('modules/', '')}: ${m[1]}`);
      }
    }
    expect(found.sort()).toEqual(KNOWN.sort());
  });
});

describe('the AI service image', () => {
  const dir = path.join(ROOT, 'ai_service');
  const DRIVERS = /\b(pymongo|motor|mongoengine|beanie|redis|aioredis|sqlalchemy|psycopg2?|asyncpg|mysql|sqlite3)\b/i;
  it('declares no database or cache driver in any requirements file', () => {
    for (const f of fs.readdirSync(dir).filter((n) => /^requirements.*\.txt$/.test(n))) {
      const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('#'));
      expect(lines.filter((l) => DRIVERS.test(l)), f).toEqual([]);
    }
  });
  it('imports no database driver in the service or the capabilities', () => {
    const files = [...walk(path.join(dir, 'src/ai_service/service'), '.py'), ...walk(path.join(dir, 'src/ai_service/capabilities'), '.py')];
    expect(files.length).toBeGreaterThan(5);
    const bad = files.filter((f) => /^\s*(?:import|from)\s+(pymongo|motor|mongoengine|beanie|redis|sqlalchemy|psycopg2?|asyncpg|sqlite3)\b/m.test(fs.readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});

describe('every AI capability has a JavaScript fallback and a parity or contract test', () => {
  const CAPABILITIES = {
    'agent.run': { js: 'backend/src/ai/runtime/runtime.js', parity: 'ai_service/tests/parity/test_agent_loop.py' },
    'coach.complete': { js: 'backend/src/ai/client/aiClient.js', parity: 'ai_service/tests/service/test_resume_coach.py' },
    'embed.texts': { js: 'backend/src/ai/client/providers/huggingFaceEmbeddings.js', parity: 'ai_service/tests/parity/test_chunking_tfidf_embedding.py' },
    'llm.complete': { js: 'backend/src/ai/client/aiClient.js', parity: 'ai_service/tests/parity/test_llm_parity.py' },
    'match.scoreJobs': { js: 'backend/src/ai/services/jobMatcher.service.js', parity: 'ai_service/tests/parity/test_scoring_calibration_skills.py' },
    'match.skills': { js: 'backend/src/modules/retrieval/seekerMatching.js', parity: 'ai_service/tests/parity/test_scoring_calibration_skills.py' },
    'resume.structure': { js: 'backend/src/ai/services/resumeParser.service.js', parity: 'ai_service/tests/parity/test_security_parse.py' },
    'retrieval.hybrid': { js: 'backend/src/modules/retrieval/hybridRank.js', parity: 'ai_service/tests/parity/test_lexical_fusion.py' },
  };
  it('the table lists exactly the capabilities serviceClient.js knows', () => {
    const text = fs.readFileSync(path.join(SRC, 'ai/serviceClient.js'), 'utf8');
    const known = [...text.matchAll(/^\s*'([a-z]+\.[A-Za-z]+)': \{ path:/gm)].map((m) => m[1]);
    expect(known.sort()).toEqual(Object.keys(CAPABILITIES).sort());
  });
  it.each(Object.entries(CAPABILITIES))('%s: fallback and test files exist', (_name, { js, parity }) => {
    expect(fs.existsSync(path.join(ROOT, js)), js).toBe(true);
    expect(fs.existsSync(path.join(ROOT, parity)), parity).toBe(true);
  });
  it('the fallback chain tests prove the service-down path (PASS-3 and chaos)', () => {
    for (const f of ['backend/test/chaos.test.js', 'backend/test/aiServiceLlm.test.js']) expect(fs.existsSync(path.join(ROOT, f))).toBe(true);
  });
});
