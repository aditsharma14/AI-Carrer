import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ForgotPasswordPage } from './ForgotPasswordPage';
import { authApi } from './api';

vi.mock('./api', () => ({ authApi: { forgotPassword: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <ForgotPasswordPage />
    </MemoryRouter>
  );
const apiError = (/** @type {any} */ status, /** @type {any} */ code = undefined) =>
  Object.assign(new Error('x'), { status, code });

describe('ForgotPasswordPage', () => {
  beforeEach(() => /** @type {any} */ (authApi.forgotPassword).mockReset());

  it('refuses an address that is not an email without calling the server', async () => {
    renderPage();
    await userEvent.type(screen.getByLabelText('Email'), 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument();
    expect(authApi.forgotPassword).not.toHaveBeenCalled();
  });

  it('says the same thing for any address: a reset link is on its way if an account exists', async () => {
    /** @type {any} */ (authApi.forgotPassword).mockResolvedValue({
      message: 'whatever the server says',
    });
    renderPage();
    await userEvent.type(screen.getByLabelText('Email'), 'someone@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(/if an account exists for that email/i);
    expect(authApi.forgotPassword).toHaveBeenCalledTimes(1); // one click, one email
    expect(authApi.forgotPassword).toHaveBeenCalledWith('someone@example.com');
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  it('reports a server problem as a problem, not as success', async () => {
    /** @type {any} */ (authApi.forgotPassword).mockRejectedValueOnce(apiError(503));
    renderPage();
    await userEvent.type(screen.getByLabelText('Email'), 'someone@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not send/i);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(authApi.forgotPassword).toHaveBeenCalledTimes(1);
  });

  it('can be completed with the keyboard alone: type, then Enter', async () => {
    /** @type {any} */ (authApi.forgotPassword).mockResolvedValue({});
    renderPage();
    await userEvent.tab(); // the logo link
    await userEvent.tab(); // the email field
    expect(screen.getByLabelText('Email')).toHaveFocus();
    await userEvent.keyboard('someone@example.com{Enter}');
    expect(await screen.findByRole('status')).toBeInTheDocument();
  });

  it('labels its field and links back to sign-in', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'email');
    expect(screen.getByRole('link', { name: 'Back to log in' })).toHaveAttribute('href', '/login');
  });
});
