import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ResetPasswordPage } from './ResetPasswordPage';
import { authApi } from './api';

vi.mock('./api', () => ({ authApi: { resetPassword: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <ResetPasswordPage />
    </MemoryRouter>
  );
const apiError = (/** @type {any} */ status, /** @type {any} */ code = undefined) =>
  Object.assign(new Error('x'), { status, code });
const TOKEN = '64b7f0f0f0f0f0f0f0f0f0f0.' + 'A'.repeat(43);

describe('ResetPasswordPage', () => {
  beforeEach(() => {
    /** @type {any} */ (authApi.resetPassword).mockReset();
    window.history.replaceState(null, '', '/reset-password#token=' + encodeURIComponent(TOKEN));
  });
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('reads the token from the link and removes it from the address bar', () => {
    renderPage();
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/reset-password');
    expect(screen.getByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
  });

  it('with no token explains the link cannot be used and offers a new one', () => {
    window.history.replaceState(null, '', '/reset-password');
    renderPage();
    expect(screen.getByRole('alert')).toHaveTextContent(
      /invalid, has already been used, or has expired/i
    );
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute(
      'href',
      '/forgot-password'
    );
  });

  it('checks the two passwords match before it asks the server', async () => {
    renderPage();
    await userEvent.type(screen.getByLabelText('New password'), 'a-long-enough-password');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'something-else-entirely');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText("Passwords don't match")).toBeInTheDocument();
    expect(authApi.resetPassword).not.toHaveBeenCalled();
  });

  it('rejects a password under 8 characters or over 72 bytes', async () => {
    renderPage();
    await userEvent.type(screen.getByLabelText('New password'), 'short');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('At least 8 characters')).toBeInTheDocument();
    expect(authApi.resetPassword).not.toHaveBeenCalled();
  });

  it('sends the token and the new password, then moves focus to the confirmation', async () => {
    /** @type {any} */ (authApi.resetPassword).mockResolvedValue({});
    renderPage();
    await userEvent.type(screen.getByLabelText('New password'), 'a-brand-new-password-1');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-brand-new-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    const heading = await screen.findByRole('heading', { name: 'Password changed' });
    expect(authApi.resetPassword).toHaveBeenCalledWith({
      token: TOKEN,
      password: 'a-brand-new-password-1',
    });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByRole('link', { name: 'Go to log in' })).toHaveAttribute('href', '/login');
  });

  it('shows the "cannot be used" page when the server says the token is spent or expired', async () => {
    /** @type {any} */ (authApi.resetPassword).mockRejectedValue(apiError(400, 'INVALID_TOKEN'));
    renderPage();
    await userEvent.type(screen.getByLabelText('New password'), 'a-brand-new-password-1');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-brand-new-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(
      await screen.findByRole('heading', { name: 'This link cannot be used' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new link' })).toBeInTheDocument();
  });

  it('keeps the form and says so for any other failure', async () => {
    /** @type {any} */ (authApi.resetPassword).mockRejectedValue(apiError(503));
    renderPage();
    await userEvent.type(screen.getByLabelText('New password'), 'a-brand-new-password-1');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a-brand-new-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not change the password/i);
    expect(screen.getByLabelText('New password')).toBeInTheDocument();
  });

  it('can be completed with the keyboard alone', async () => {
    /** @type {any} */ (authApi.resetPassword).mockResolvedValue({});
    renderPage();
    await userEvent.tab(); // logo
    await userEvent.tab();
    expect(screen.getByLabelText('New password')).toHaveFocus();
    await userEvent.keyboard('a-brand-new-password-1');
    await userEvent.tab();
    expect(screen.getByLabelText('Confirm new password')).toHaveFocus();
    await userEvent.keyboard('a-brand-new-password-1{Enter}');
    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeInTheDocument();
  });
});
