import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const stubProvider = require('../src/ai/client/providers/stubProvider');
const buildResumeReviewerPrompt = require('../src/ai/prompts/resumeReviewer.v1');

describe('stub provider fixtures', () => {
  it('reviews structured resume data without a service-supplied callback', async () => {
    const result = await stubProvider.complete({
      promptVersion: 'resumeReviewer.v1',
      messages: buildResumeReviewerPrompt({
        summary: 'Short',
        skills: ['Node.js'],
        experience: [{ title: 'Engineer', description: 'Built an API.' }],
        education: [],
      }),
    });

    expect(result.content.suggestions).toEqual([
      {
        section: 'Summary',
        issue: 'Summary is missing or too short to convey your background.',
        suggestion: 'Add 2-3 sentences covering your role, years of experience, and your strongest skill area.',
        severity: 'medium',
      },
      {
        section: 'Skills',
        issue: 'Fewer than 3 skills listed.',
        suggestion: 'List the specific tools and technologies you used in each role, not just general skills.',
        severity: 'high',
      },
      {
        section: 'Experience — Engineer',
        issue: 'Description is missing or too brief to show impact.',
        suggestion: 'Add a quantified result, e.g. "Reduced page load time by 40%" instead of a duty list.',
        severity: 'medium',
      },
    ]);
  });
});
