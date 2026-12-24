import { describe, it, expect } from 'vitest';
import { describeEntry } from './auditText';

// P2-18: the audit log is read by a person, so it says "changed a member's role from Recruiter to Hiring manager", not
// `member.role_changed {"role":"interviewer"}` or `http.post /api/v1/jobs`.
describe('describeEntry', () => {
  it('says what happened in words, with the details in words', () => {
    expect(
      describeEntry({ action: 'member.role_changed', metadata: { role: 'interviewer' } }).text
    ).toBe("Changed a member's role to Interviewer");
    expect(
      describeEntry({
        action: 'member.invited',
        metadata: { email: 'a@b.test', role: 'hiring_manager' },
      }).text
    ).toBe('Invited a@b.test as Hiring manager');
    expect(
      describeEntry({ action: 'job.status_changed', metadata: { from: 'draft', to: 'open' } }).text
    ).toBe('Changed a job from draft to open');
    expect(describeEntry({ action: 'member.removed' }).text).toBe('Removed a member');
  });

  it('turns the recorded web request into words, with no ids or paths', () => {
    expect(describeEntry({ action: 'http.post /api/v1/jobs' }).text).toBe('Created a job');
    expect(describeEntry({ action: 'http.patch /api/v1/jobs/:jobId' }).text).toBe('Changed a job');
    expect(describeEntry({ action: 'http.delete /api/v1/resumes/:resumeId' }).text).toBe(
      'Deleted a resume'
    );
    expect(describeEntry({ action: 'http.post /api/v1/jobs/:jobId/match' }).text).toBe(
      'Ran job matching'
    );
  });

  it('never shows raw JSON or an underscore name, even for an action nobody described', () => {
    const { text } = describeEntry({
      action: 'thing.did_something',
      metadata: { some_key: 'a_value', n: 3 },
    });
    expect(text).not.toMatch(/[{}"_]/);
    expect(text).toContain('did something');
  });
});
