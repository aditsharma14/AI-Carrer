import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, apiError, LISTEN } from './msw';
import { renderApp } from './harness';
import { downloadJson } from '../features/account/downloadJson';

// Profile and account screens through the real app: edit the profile, change the password (which signs out), end every session,
// download your data, delete your account.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const shell = () => [
  ...signedIn('seeker'),
  http.get(`${API}/demo/accounts`, () => apiError('no', 404, 'NOT_FOUND')),
];

describe('profile settings', () => {
  it('saves a new name', async () => {
    let body = /** @type {any} */ (null);
    server.use(
      ...shell(),
      http.patch(`${API}/users/me`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ id: 'u1', ...body });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/settings/profile');
    const name = await screen.findByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Samantha Seeker');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Profile updated')).toBeInTheDocument();
    expect(body.name).toBe('Samantha Seeker');
  });

  it('changing the email asks for the password, says nothing has changed yet, and keeps the typed address if it fails', async () => {
    let body = /** @type {any} */ (null);
    let fail = true;
    server.use(
      ...shell(),
      http.post(`${API}/users/me/email`, async ({ request }) => {
        body = await request.json();
        return fail
          ? apiError('Current password is incorrect', 400)
          : HttpResponse.json({ message: 'sent' }, { status: 202 });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/settings/profile');
    await user.type(await screen.findByLabelText('New email address'), 'new.address@example.test');
    await user.type(screen.getByLabelText('Your password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Send confirmation link' }));
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
    expect(screen.getByLabelText('New email address')).toHaveValue('new.address@example.test');
    expect(screen.queryByText(/We sent a link to/)).toBeNull();

    fail = false;
    await user.clear(screen.getByLabelText('Your password'));
    await user.type(screen.getByLabelText('Your password'), 'right-password');
    await user.click(screen.getByRole('button', { name: 'Send confirmation link' }));
    expect(await screen.findByText(/We sent a link to/)).toBeInTheDocument();
    expect(body).toEqual({
      newEmail: 'new.address@example.test',
      currentPassword: 'right-password',
    });
    // The address on the account is still the old one: it only changes when the link is opened.
    expect(screen.getByText('sam@example.test')).toBeInTheDocument();
  });

  it('does not send an empty name', async () => {
    server.use(...shell());
    const user = userEvent.setup();
    renderApp('/app/settings/profile');
    await user.clear(await screen.findByLabelText('Name'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findAllByText(/name|required|at least/i)).not.toHaveLength(0);
  });

  it('changes the password and then signs the person out', async () => {
    server.use(
      ...shell(),
      http.post(`${API}/users/me/password`, () => HttpResponse.json({ ok: true })),
      http.post(`${API}/auth/logout`, () => HttpResponse.json({ ok: true }))
    );
    const user = userEvent.setup();
    renderApp('/app/settings/profile');
    await user.type(await screen.findByLabelText('Current password'), 'old-long-password');
    await user.type(screen.getAllByLabelText('New password')[0], 'a-new-long-password');
    await user.type(screen.getByLabelText('Confirm new password'), 'a-new-long-password');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });

  it('ends every session', async () => {
    let everywhere = false;
    server.use(
      ...shell(),
      http.post(`${API}/auth/logout-all`, () => {
        everywhere = true;
        return HttpResponse.json({ ok: true });
      }),
      http.post(`${API}/auth/logout`, () => HttpResponse.json({ ok: true }))
    );
    const user = userEvent.setup();
    renderApp('/app/settings/profile');
    await user.click(await screen.findByRole('button', { name: 'Log out of all devices' }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(everywhere).toBe(true);
  });

  it('logs out from the account menu', async () => {
    server.use(
      ...shell(),
      http.post(`${API}/auth/logout`, () => HttpResponse.json({ ok: true })),
      http.get(`${API}/resumes/latest-ats-score`, () => HttpResponse.json(null)),
      http.get(`${API}/coaching/skill-gap/latest`, () => HttpResponse.json(null)),
      http.get(`${API}/learning/recommendations/latest`, () => HttpResponse.json(null))
    );
    const user = userEvent.setup();
    renderApp('/app/dashboard');
    await user.click(await screen.findByRole('button', { name: 'Account menu' }));
    await user.click(await screen.findByRole('menuitem', { name: /log out/i }));
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });
});

describe('account and data', () => {
  it('resends the verification email for an unconfirmed address', async () => {
    server.use(
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 't' })),
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json({
          id: 'u1',
          name: 'Sam',
          email: 'sam@example.test',
          emailVerified: false,
        })
      ),
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json([{ orgId: 'o1', orgName: 'A', role: 'seeker' }])
      ),
      http.post(`${API}/auth/verify-email/resend`, () => HttpResponse.json({ sent: true }))
    );
    const user = userEvent.setup();
    renderApp('/app/settings/account');
    await user.click(await screen.findByRole('button', { name: 'Send verification email' }));
    expect(await screen.findByText(/verification email sent/i)).toBeInTheDocument();
  });

  it('downloads the data after the password is confirmed, and refuses a wrong password', async () => {
    const created = vi.fn(() => 'blob:x');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() })
    );
    let wrong = true;
    server.use(
      ...shell(),
      http.post(`${API}/users/me/export`, () =>
        wrong
          ? apiError('bad password', 403, 'REAUTH_FAILED')
          : HttpResponse.json({ user: { id: 'u1' } })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/settings/account');
    await user.type(await screen.findByLabelText('Confirm your password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Download my data' }));
    expect(await screen.findByText('That password is not correct.')).toBeInTheDocument();
    wrong = false;
    await user.click(screen.getByRole('button', { name: 'Download my data' }));
    expect(await screen.findByText('Your data has been downloaded')).toBeInTheDocument();
    expect(created).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('deletes the account after typing DELETE and ends up signed out on the sign-in page', async () => {
    let sent = /** @type {any} */ (null);
    server.use(
      ...shell(),
      http.delete(`${API}/users/me`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ok: true });
      }),
      http.post(`${API}/auth/logout`, () => HttpResponse.json({ ok: true }))
    );
    const user = userEvent.setup();
    renderApp('/app/settings/account');
    await user.click(await screen.findByRole('button', { name: /delete my account/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete your account' });
    await user.type(within(dialog).getByLabelText('Your password'), 'a-long-password');
    await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Welcome back' })
    ).toBeInTheDocument();
    expect(sent).toEqual({ password: 'a-long-password', confirm: 'DELETE' });
  });

  it('explains which organizations block the deletion', async () => {
    server.use(
      ...shell(),
      http.delete(`${API}/users/me`, () =>
        HttpResponse.json(
          {
            code: 'LAST_ADMIN',
            message: 'You are the last admin of these organizations',
            details: {
              organizations: [
                { orgId: 'o1', name: 'Acme', otherMembers: 2 },
                { orgId: 'o2', name: '', otherMembers: 1 },
              ],
            },
          },
          { status: 409 }
        )
      )
    );
    const user = userEvent.setup();
    renderApp('/app/settings/account');
    await user.click(await screen.findByRole('button', { name: /delete my account/i }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Your password'), 'a-long-password');
    await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Acme (2 other members)');
    expect(alert).toHaveTextContent('An organization (1 other member)');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a wrong password and a general failure differently', async () => {
    let code = 'REAUTH_FAILED';
    server.use(
      ...shell(),
      http.delete(`${API}/users/me`, () =>
        apiError('Server trouble', code === 'REAUTH_FAILED' ? 403 : 500, code)
      )
    );
    const user = userEvent.setup();
    renderApp('/app/settings/account');
    await user.click(await screen.findByRole('button', { name: /delete my account/i }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Your password'), 'a-long-password');
    await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
    expect(await within(dialog).findByText('That password is not correct.')).toBeInTheDocument();
    code = 'INTERNAL';
    await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Server trouble');
  });
});

describe('downloadJson', () => {
  it('writes the data as a pretty-printed JSON file and cleans up', () => {
    const blobs = /** @type {Blob[]} */ ([]);
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (/** @type {Blob} */ b) => (blobs.push(b), 'blob:y'),
        revokeObjectURL: vi.fn(),
      })
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    downloadJson({ a: 1 }, 'x.json');
    expect(blobs[0].type).toBe('application/json');
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('a[download]')).toBeNull();
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});
