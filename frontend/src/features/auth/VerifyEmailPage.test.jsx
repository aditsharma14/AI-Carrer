import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { VerifyEmailPage } from './VerifyEmailPage';
import { authApi } from './api';

vi.mock('./api', () => ({ authApi: { verifyEmail: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <VerifyEmailPage />
    </MemoryRouter>
  );
const apiError = (/** @type {any} */ status, /** @type {any} */ code = undefined) =>
  Object.assign(new Error('x'), { status, code });
const TOKEN = '64b7f0f0f0f0f0f0f0f0f0f0.' + 'B'.repeat(43);

describe('VerifyEmailPage', () => {
  beforeEach(() => {
    /** @type {any} */ (authApi.verifyEmail).mockReset();
    window.history.replaceState(null, '', '/verify-email#token=' + encodeURIComponent(TOKEN));
  });
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('confirms the address on arrival, once, and clears the token from the address bar', async () => {
    /** @type {any} */ (authApi.verifyEmail).mockResolvedValue({ verified: true });
    renderPage();
    const heading = await screen.findByRole('heading', { name: 'Email confirmed' });
    expect(authApi.verifyEmail).toHaveBeenCalledTimes(1);
    expect(authApi.verifyEmail).toHaveBeenCalledWith(TOKEN);
    expect(window.location.hash).toBe('');
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByRole('link', { name: 'Continue' })).toBeInTheDocument();
  });

  it('says the link is unusable when the server refuses it', async () => {
    /** @type {any} */ (authApi.verifyEmail).mockRejectedValue(apiError(400, 'INVALID_TOKEN'));
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'This link cannot be used' })
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/expired/i);
  });

  it('does not call the server when there is no token', () => {
    window.history.replaceState(null, '', '/verify-email');
    renderPage();
    expect(authApi.verifyEmail).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'This link cannot be used' })).toBeInTheDocument();
  });

  it('tells a server failure apart from a bad link', async () => {
    /** @type {any} */ (authApi.verifyEmail).mockRejectedValue(apiError(503));
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'We could not confirm your email' })
    ).toBeInTheDocument();
  });
});
