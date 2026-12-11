import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const stubProvider = require('../src/ai/client/providers/stubProvider');
const buildAtsScorerPrompt = require('../src/ai/prompts/atsScorer.v1');
const buildCandidateRankerPrompt = require('../src/ai/prompts/candidateRanker.v2');
const buildCandidateSummaryPrompt = require('../src/ai/prompts/candidateSummary.v2');
const buildInterviewGeneratorPrompt = require('../src/ai/prompts/interviewGenerator.v1');
const buildJobMatcherPrompt = require('../src/ai/prompts/jobMatcher.v2');
const buildLearningRecommenderPrompt = require('../src/ai/prompts/learningRecommender.v2');
const buildMockInterviewAgentPrompt = require('../src/ai/prompts/mockInterviewAgent.v2');
const buildResumeReviewerPrompt = require('../src/ai/prompts/resumeReviewer.v1');
const buildSkillGapPrompt = require('../src/ai/prompts/skillGapAnalyzer.v2');

describe('stub provider fixtures', () => {
  it('recommends resources and proposes the learning-plan tool when available', async () => {
    const gaps = [
      { skill: 'Docker', priority: 'high' },
      { skill: 'Haskell', priority: 'medium' },
      { skill: 'API design', priority: 'low' },
    ];
    const result = await stubProvider.complete({
      promptVersion: 'learningRecommender.v2',
      messages: buildLearningRecommenderPrompt({ targetRole: 'Backend Engineer', gaps }),
      agent: true,
      tools: [{ name: 'saveLearningPlan' }],
    });

    expect(result.content).toEqual({
      reply: null,
      toolCall: {
        name: 'saveLearningPlan',
        args: {
          items: [
            { skill: 'Docker', title: 'Docker Get Started Guide', provider: 'docker.com', url: 'https://docs.docker.com/get-started' },
            { skill: 'Haskell', title: 'Recommended courses', provider: 'Coursera', url: 'https://www.coursera.org' },
            { skill: 'API design', title: 'Designing Web APIs', provider: "O'Reilly", url: null },
          ],
        },
      },
    });
  });

  it('grades mock interviews deterministically from the transcript', async () => {
    const transcript = [
      { role: 'assistant', text: 'Tell me about a service you scaled.' },
      { role: 'user', text: 'I moved a monolith to queues and measured the result.' },
      { role: 'assistant', text: 'How do you test a deployment?' },
      { role: 'user', text: 'I test it.' },
    ];
    const result = await stubProvider.complete({
      promptVersion: 'mockInterviewAgent.v2',
      messages: buildMockInterviewAgentPrompt({ targetRole: 'Backend Engineer', transcript }),
    });

    expect(result.content).toEqual({
      strengths: ['Answers were detailed and specific.', 'Communicated clearly across multiple questions.'],
      improvements: ['Add more concrete examples to back up claims.', 'Expand on the impact or outcome of each story.'],
      scorePerQuestion: [
        { question: 'Tell me about a service you scaled.', score: 80 },
        { question: 'How do you test a deployment?', score: 52 },
      ],
    });
    const agentResult = await stubProvider.complete({
      promptVersion: 'mockInterviewAgent.v2',
      messages: buildMockInterviewAgentPrompt({ targetRole: 'Backend Engineer', transcript }),
      agent: true,
    });
    expect(agentResult.content).toEqual({ reply: result.content, toolCall: null });
  });

  it('summarizes candidate match data from the prompt', async () => {
    const result = await stubProvider.complete({
      promptVersion: 'candidateSummary.v2',
      messages: buildCandidateSummaryPrompt({
        candidateProfile: { name: 'Asha Verma' },
        matchResult: { score: 82, matchedSkills: ['Node.js', 'Redis'], gapSkills: ['Kubernetes'] },
      }),
      agent: true,
    });

    expect(result.content).toEqual({
      reply: "Asha Verma matches 82% of this role's requirements, with strong alignment in Node.js and Redis. They don't yet show experience with Kubernetes.",
      toolCall: null,
    });
  });

  it('explains skill gaps and strengths from the prompt', async () => {
    const result = await stubProvider.complete({
      promptVersion: 'skillGapAnalyzer.v2',
      messages: buildSkillGapPrompt({ targetRole: 'Backend Engineer', gaps: [{ skill: 'Redis' }, { skill: 'Docker' }], strengths: ['Node.js', 'SQL'] }),
    });

    expect(result.content).toBe("You're missing 2 key skill(s) for Backend Engineer, most importantly Redis. Your existing strengths in Node.js and SQL are a solid foundation to build from.");
  });

  it('generates role-specific interview questions from the prompt', async () => {
    const result = await stubProvider.complete({
      promptVersion: 'interviewGenerator.v1',
      messages: buildInterviewGeneratorPrompt({ targetRole: 'Backend Engineer', jobDescription: '', type: 'technical' }),
    });

    expect(result.content.questions).toHaveLength(5);
    expect(result.content.questions[0].question).toContain("the Backend Engineer role's core");
  });

  it('explains which candidate ranked higher from the scores', async () => {
    const result = await stubProvider.complete({
      promptVersion: 'candidateRanker.v2',
      messages: buildCandidateRankerPrompt({ score: 76, matchedSkills: ['React'] }, { score: 72, matchedSkills: ['Node.js'] }),
    });

    expect(result.content).toBe('Candidate A ranked higher with a 76% match versus 72%.');
  });

  it('explains a job match using the score and first two matched skills', async () => {
    const result = await stubProvider.complete({
      promptVersion: 'jobMatcher.v2',
      messages: buildJobMatcherPrompt({ jobTitle: 'Engineer', score: 76, matchedSkills: ['React', 'Node.js', 'SQL'], gapSkills: [] }),
    });

    expect(result.content).toBe('Matches 76% on this role, with strength in React and Node.js.');
  });

  it('explains the deterministic ATS score and missing keywords from the prompt', async () => {
    const result = await stubProvider.complete({
      promptVersion: 'atsScorer.v1',
      messages: buildAtsScorerPrompt({ score: 76, breakdown: [], missingKeywords: ['Kubernetes', 'Redis'] }, 'role'),
    });

    expect(result.content).toBe('This resume scores 76/100. Consider adding: Kubernetes, Redis.');
  });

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
