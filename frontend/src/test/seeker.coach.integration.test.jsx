import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// The coach chat (with an approval the coach asks for) and the mock interview, from start to feedback.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('career coach', () => {
  const chat = (/** @type {any[]} */ extra = []) => [
    ...signedIn('seeker'),
    http.post(`${API}/coaching/sessions`, () => HttpResponse.json({ id: 's1' }, { status: 201 })),
    http.get(`${API}/coaching/sessions`, () => HttpResponse.json({ items: [] })),
    ...extra,
  ];

  it('sends a message, shows the answer, and sends the next one in the same session', async () => {
    const asked = /** @type {string[]} */ ([]);
    server.use(
      ...chat([
        http.post(`${API}/coaching/sessions/s1/messages`, async ({ request }) => {
          asked.push(/** @type {any} */ (await request.json()).message);
          return HttpResponse.json({ message: `Answer ${asked.length}` });
        }),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/coach');
    expect(await screen.findByText('Start a conversation')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send/i })).toBeDisabled();
    await user.type(screen.getByLabelText('Your message'), 'How do I improve my resume?');
    await user.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByText('Answer 1')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your message'), 'And then?{Enter}');
    expect(await screen.findByText('Answer 2')).toBeInTheDocument();
    expect(asked).toEqual(['How do I improve my resume?', 'And then?']);
  });

  it('says so when the coach cannot answer', async () => {
    server.use(
      ...chat([
        http.post(`${API}/coaching/sessions/s1/messages`, () =>
          apiError('AI is down', 503, 'AI_SERVICE_UNAVAILABLE')
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/coach');
    await user.type(await screen.findByLabelText('Your message'), 'Hello');
    await user.click(screen.getByRole('button', { name: /send/i }));
    // A server fault is never shown as the server wrote it: our wording for the code.
    expect(await screen.findByText(/needs the AI service/i)).toBeInTheDocument();
  });

  it('asks before the coach acts, and carries out the decision', async () => {
    const decisions = /** @type {string[]} */ ([]);
    server.use(
      ...chat([
        http.post(`${API}/coaching/sessions/s1/messages`, () =>
          HttpResponse.json({
            message: 'I can save a plan.',
            pendingRun: { runId: 'run1', description: 'Save a learning plan with 2 resources' },
          })
        ),
        http.post(`${API}/agent-runs/run1/decision`, async ({ request }) => {
          decisions.push(/** @type {any} */ (await request.json()).decision);
          return HttpResponse.json({ reply: 'Saved your plan.' });
        }),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/coach');
    await user.type(await screen.findByLabelText('Your message'), 'Make me a plan');
    await user.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByText('Save a learning plan with 2 resources')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /approve/i }));
    expect(await screen.findByText('Saved your plan.')).toBeInTheDocument();
    expect(decisions).toEqual(['approve']);
    expect(screen.queryByRole('group', { name: 'Approval needed' })).not.toBeInTheDocument();
  });

  it('lets the user decline, and shows a failed decision', async () => {
    let fail = true;
    server.use(
      ...chat([
        http.post(`${API}/coaching/sessions/s1/messages`, () =>
          HttpResponse.json({
            message: 'ok',
            pendingRun: { runId: 'run2', description: 'Delete my notes' },
          })
        ),
        http.post(`${API}/agent-runs/run2/decision`, () =>
          fail ? apiError('Run expired', 409, 'CONFLICT') : HttpResponse.json({})
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/coach');
    await user.type(await screen.findByLabelText('Your message'), 'Do it');
    await user.click(screen.getByRole('button', { name: /send/i }));
    await user.click(await screen.findByRole('button', { name: /reject/i }));
    expect(await screen.findByText('Run expired')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: /reject/i }));
    expect(await screen.findByText('Okay, I will not do that.')).toBeInTheDocument();
  });
});

describe('mock interview', () => {
  const SESSION = {
    id: 'm1',
    targetRole: 'Product Manager',
    status: 'in_progress',
    createdAt: '2026-12-01T10:00:00Z',
    totalQuestions: 2,
    transcript: [{ role: 'assistant', text: 'Tell me about a launch.' }],
  };

  it('starts a session from a role and a type, then answers until it completes and shows the feedback', async () => {
    let completed = false;
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/interviews/mock-sessions`, () =>
        HttpResponse.json({ items: [], nextCursor: null })
      ),
      http.post(`${API}/interviews/generate`, async ({ request }) => {
        expect(/** @type {any} */ (await request.json())).toEqual({
          targetRole: 'Product Manager',
          type: 'behavioral',
        });
        return HttpResponse.json({ interviewSetId: '64b0000000000000000000b1' });
      }),
      http.post(`${API}/interviews/mock-sessions`, () =>
        HttpResponse.json(SESSION, { status: 201 })
      ),
      http.get(`${API}/interviews/mock-sessions/m1`, () =>
        HttpResponse.json(
          completed
            ? {
                ...SESSION,
                status: 'completed',
                feedback: {
                  strengths: ['Clear structure'],
                  improvements: ['Use numbers'],
                  scorePerQuestion: [
                    { question: 'Tell me about a launch.', score: 82 },
                    { question: 'Hard one', score: 40 },
                    { question: 'Mid', score: 60 },
                  ],
                },
              }
            : SESSION
        )
      ),
      http.post(`${API}/interviews/mock-sessions/m1/respond`, () => {
        completed = true;
        return HttpResponse.json({
          ...SESSION,
          status: 'completed',
          feedback: {
            strengths: ['Clear structure'],
            improvements: ['Use numbers'],
            scorePerQuestion: [
              { question: 'Tell me about a launch.', score: 82 },
              { question: 'Hard one', score: 40 },
              { question: 'Mid', score: 60 },
            ],
          },
        });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/interview/mock');
    expect(await screen.findByText('No sessions yet')).toBeInTheDocument();
    const start = screen.getByRole('button', { name: /start/i });
    expect(start).toBeDisabled();
    await user.type(screen.getByPlaceholderText(/target role/i), 'Product Manager');
    await user.click(start);
    expect(
      await screen.findByRole('heading', { name: /mock interview — product manager/i })
    ).toBeInTheDocument();
    await user.type(
      screen.getByPlaceholderText('Type your answer...'),
      'I launched a billing product.'
    );
    await user.click(screen.getByRole('button', { name: '' }));
    expect(await screen.findByRole('heading', { name: 'Interview Feedback' })).toBeInTheDocument();
    expect(screen.getByText('Clear structure')).toBeInTheDocument();
    expect(screen.getByText('82/100')).toBeInTheDocument();
    expect(screen.getByText('40/100')).toBeInTheDocument();
    expect(screen.getByText('60/100')).toBeInTheDocument();
  });

  it('keeps the typed answer and offers a retry when sending fails', async () => {
    let fail = true;
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/interviews/mock-sessions/m1`, () => HttpResponse.json(SESSION)),
      http.post(`${API}/interviews/mock-sessions/m1/respond`, () =>
        fail
          ? apiError('x', 500, 'INTERNAL')
          : HttpResponse.json({
              ...SESSION,
              transcript: [
                ...SESSION.transcript,
                { role: 'user', text: 'My answer' },
                { role: 'assistant', text: 'Next question?' },
              ],
            })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/interview/mock/m1');
    const box = await screen.findByPlaceholderText('Type your answer...');
    await user.type(box, 'My answer{Enter}');
    expect(await screen.findByText(/couldn't send that answer/i)).toBeInTheDocument();
    expect(box).toHaveValue('My answer');
    fail = false;
    await user.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('Next question?')).toBeInTheDocument();
  });

  it('lists past sessions and opens in-progress and completed ones in the right place', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/interviews/mock-sessions`, () =>
        HttpResponse.json({
          items: [SESSION, { ...SESSION, id: 'm2', targetRole: 'Designer', status: 'completed' }],
          nextCursor: null,
        })
      ),
      http.get(`${API}/interviews/mock-sessions/m2`, () =>
        HttpResponse.json({ ...SESSION, id: 'm2', targetRole: 'Designer', status: 'completed' })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/interview/mock');
    expect(await screen.findByText('in progress')).toBeInTheDocument();
    await user.click(screen.getByText('Designer'));
    expect(await screen.findByRole('heading', { name: 'Interview Feedback' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to mock interview/i })).toBeInTheDocument();
  });

  it('shows an error when past sessions cannot be loaded', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/interviews/mock-sessions`, () => apiError('x', 500, 'INTERNAL'))
    );
    renderApp('/app/interview/mock');
    expect(await screen.findByText(/couldn't load your sessions/i)).toBeInTheDocument();
  });

  it('says so when the session cannot start', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/interviews/mock-sessions`, () =>
        HttpResponse.json({ items: [], nextCursor: null })
      ),
      http.post(`${API}/interviews/generate`, () => apiError('Quota used up', 429, 'RATE_LIMITED'))
    );
    const user = userEvent.setup();
    renderApp('/app/interview/mock');
    await user.type(await screen.findByPlaceholderText(/target role/i), 'Designer');
    await user.click(screen.getByRole('button', { name: /start/i }));
    expect(await screen.findByText('Quota used up')).toBeInTheDocument();
  });
});
