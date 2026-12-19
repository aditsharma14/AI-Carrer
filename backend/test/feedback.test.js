// Phase 2: the in-app feedback widget's backend. Validation, what is stored, what is logged (no email, no name), and the declarations the
// repository gates look for (tenant scope, account export and erasure inventory).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { feedbackSchema } = require('../src/modules/feedback/feedback.validation');
const feedbackService = require('../src/modules/feedback/feedback.service');
const feedbackRepository = require('../src/modules/feedback/feedback.repository');
const logger = require('../src/config/logger');
const { OWNED } = require('../src/modules/identity/accountData.inventory');

afterEach(() => vi.restoreAllMocks());
const parse = (body) => feedbackSchema.safeParse({ body });

describe('feedback validation', () => {
  it('accepts a message with an optional rating and page', () => {
    expect(parse({ message: 'The match score confused me.', rating: 3, page: '/app/job-matching' }).success).toBe(true);
    expect(parse({ message: 'Nice.' }).success).toBe(true);
  });
  it('refuses empty or oversized messages, out-of-range ratings and unknown fields', () => {
    expect(parse({ message: '' }).success).toBe(false);
    expect(parse({ message: '   ' }).success).toBe(false);
    expect(parse({ message: 'x'.repeat(2001) }).success).toBe(false);
    expect(parse({ message: 'ok', rating: 0 }).success).toBe(false);
    expect(parse({ message: 'ok', rating: 6 }).success).toBe(false);
    expect(parse({ message: 'ok', rating: 2.5 }).success).toBe(false);
    expect(parse({ message: 'ok', orgId: 'someone-else' }).success).toBe(false);
    expect(parse({ message: 'ok', page: 'p'.repeat(201) }).success).toBe(false);
  });
});

describe('feedback service', () => {
  it('stores the message under the CALLER\'s organization and user, never ids from the body', async () => {
    const create = vi.spyOn(feedbackRepository, 'create').mockResolvedValue({ _id: 'f1' });
    vi.spyOn(logger, 'info').mockImplementation(() => {});
    const out = await feedbackService.submit('org-1', 'user-1', { message: ' Great tool ', rating: 5, page: '/app/dashboard' });
    expect(create).toHaveBeenCalledWith('org-1', 'user-1', { message: 'Great tool', rating: 5, page: '/app/dashboard' });
    expect(out).toEqual({ id: 'f1' });
  });

  it('logs the feedback with its rating and page but never the caller\'s email or name', async () => {
    vi.spyOn(feedbackRepository, 'create').mockResolvedValue({ _id: 'f2' });
    const info = vi.spyOn(logger, 'info').mockImplementation(() => {});
    await feedbackService.submit('org-1', 'user-1', { message: 'Please add dark mode', rating: 4, page: '/app/coach' });
    const [name, fields] = info.mock.calls.find((c) => c[0] === 'feedback.received');
    expect(name).toBe('feedback.received');
    expect(fields).toMatchObject({ rating: 4, page: '/app/coach', message: 'Please add dark mode' });
    expect(JSON.stringify(fields)).not.toMatch(/@|email|name/i);
  });
});

describe('declarations the other gates read', () => {
  it('Feedback is in the account-erasure inventory by user id', () => {
    expect(OWNED).toContainEqual(['Feedback', 'userId']);
  });
  it('the model is tenant-scoped', () => {
    expect(fs.readFileSync(path.join(__dirname, '../src/modules/feedback/feedback.model.js'), 'utf8')).toContain('tenantScopePlugin');
  });
});
