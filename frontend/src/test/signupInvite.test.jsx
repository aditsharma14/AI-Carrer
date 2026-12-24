import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, anonymous, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// P2-13: the page a person lands on from an invitation email knows who they are and which organization asked, and nobody has to invent
// "a name for your workspace" to get an account.
beforeAll(() => server.listen(LISTEN));
afterEach(() => {
  server.resetHandlers();
  window.history.replaceState(null, '', '/');
});
afterAll(() => server.close());

const TOKEN = `${'a'.repeat(24)}.${'B'.repeat(43)}`;
const PREVIEW = { email: 'new-hire@example.test', orgName: 'Acme Hiring', role: 'recruiter' };

/** @param {{ body: any }} sent */
const signupHandler = (sent) =>
  http.post(`${API}/auth/signup`, async ({ request }) => {
    sent.body = await request.json();
    return apiError('We could not create an account with these details.', 409, 'CONFLICT');
  });

describe('signing up from an invitation link', () => {
  it('names the organization and the role, fills in the address, and asks for no workspace name', async () => {
    const sent = { body: /** @type {any} */ (null) };
    let previewBody = /** @type {any} */ (null);
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/invitation`, async ({ request }) => {
        previewBody = await request.json();
        return HttpResponse.json(PREVIEW);
      }),
      signupHandler(sent)
    );
    window.history.replaceState(null, '', `/signup#invite=${encodeURIComponent(TOKEN)}`);
    const user = userEvent.setup();
    renderApp('/signup');
    expect(
      await screen.findByText(
        (_, el) =>
          el?.tagName === 'P' &&
          /invited to join Acme Hiring as a Recruiter/.test(el.textContent || '')
      )
    ).toBeInTheDocument();
    expect(previewBody).toEqual({ inviteToken: TOKEN });
    expect(screen.getByLabelText('Email')).toHaveValue('new-hire@example.test');
    expect(screen.getByLabelText('Email')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: /I'm hiring/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/workspace|company/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Full name'), 'New Hire');
    await user.type(screen.getByLabelText('Password'), 'a-long-enough-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(sent.body).not.toBeNull());
    expect(sent.body).toMatchObject({
      email: 'new-hire@example.test',
      role: 'seeker',
      organizationName: "New Hire's workspace",
      inviteToken: TOKEN,
    });
  });

  it('says so when the link is no longer valid, and does not send it', async () => {
    const sent = { body: /** @type {any} */ (null) };
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/invitation`, () =>
        apiError('This link is not valid any more. Ask for a new one.', 400, 'INVALID_TOKEN')
      ),
      signupHandler(sent)
    );
    window.history.replaceState(null, '', `/signup#invite=${encodeURIComponent(TOKEN)}`);
    renderApp('/signup');
    expect(await screen.findByText(/invitation link is no longer valid/i)).toBeInTheDocument();
    expect(sent.body).toBeNull();
  });
});

describe('signing up without a link', () => {
  it('a seeker may leave the workspace name empty', async () => {
    const sent = { body: /** @type {any} */ (null) };
    server.use(...anonymous(), signupHandler(sent));
    const user = userEvent.setup();
    renderApp('/signup');
    await user.type(await screen.findByLabelText('Full name'), 'Sam Seeker');
    await user.type(screen.getByLabelText('Email'), 'sam@example.test');
    await user.type(screen.getByLabelText('Password'), 'a-long-enough-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(sent.body).not.toBeNull());
    expect(sent.body).toMatchObject({ role: 'seeker', organizationName: "Sam Seeker's workspace" });
  });

  it('a company must still be named, and the message names the field', async () => {
    const user = userEvent.setup();
    server.use(...anonymous());
    renderApp('/signup');
    await user.click(await screen.findByRole('button', { name: /I'm hiring/i }));
    await user.type(screen.getByLabelText('Full name'), 'Ada Admin');
    await user.type(screen.getByLabelText('Email'), 'ada@example.test');
    await user.type(screen.getByLabelText('Password'), 'a-long-enough-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/company name is required/i)).toBeInTheDocument();
  });
});
