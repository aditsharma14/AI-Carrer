import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AccountSettingsPage } from './AccountSettingsPage';
import { authApi } from '../auth/api';
import { profileApi } from '../profile/api';
import { downloadJson } from './downloadJson';

const logout = vi.fn();
let currentUser = { id: '1', name: 'Ann', email: 'ann@example.com', emailVerified: false };
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: currentUser, logout }) }));
vi.mock('../auth/api', () => ({ authApi: { resendVerification: vi.fn() } }));
vi.mock('../profile/api', () => ({
  profileApi: { exportAccount: vi.fn(), deleteAccount: vi.fn() },
}));
vi.mock('./downloadJson', () => ({ downloadJson: vi.fn() }));
const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: () => navigate,
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <AccountSettingsPage />
    </MemoryRouter>
  );
const apiError = (/** @type {any} */ status, /** @type {any} */ code, extra = {}) =>
  Object.assign(new Error(/** @type {any} */ (extra).message || 'x'), { status, code, ...extra });

describe('AccountSettingsPage', () => {
  beforeEach(() => {
    currentUser = { id: '1', name: 'Ann', email: 'ann@example.com', emailVerified: false };
    for (const fn of [
      authApi.resendVerification,
      profileApi.exportAccount,
      profileApi.deleteAccount,
      downloadJson,
      logout,
      navigate,
    ])
      /** @type {any} */ (fn).mockReset();
  });

  describe('email verification', () => {
    it('offers to send a verification email while the address is unconfirmed, and says what happened', async () => {
      /** @type {any} */ (authApi.resendVerification).mockResolvedValue({ alreadyVerified: false });
      renderPage();
      expect(screen.getByText('(not confirmed yet)')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Send verification email' }));
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/verification email sent/i)
      );
    });

    it('explains the hourly limit', async () => {
      /** @type {any} */ (authApi.resendVerification).mockRejectedValue(
        apiError(429, 'RATE_LIMITED')
      );
      renderPage();
      await userEvent.click(screen.getByRole('button', { name: 'Send verification email' }));
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/sent recently/i));
    });

    it('shows no button once the address is confirmed', () => {
      currentUser = { ...currentUser, emailVerified: true };
      renderPage();
      expect(screen.getByText('(confirmed)')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Send verification email' })
      ).not.toBeInTheDocument();
    });
  });

  describe('download your data', () => {
    it('asks for the password again and refuses an empty one', async () => {
      renderPage();
      await userEvent.click(screen.getByRole('button', { name: 'Download my data' }));
      expect(await screen.findByText('Enter your password')).toBeInTheDocument();
      expect(profileApi.exportAccount).not.toHaveBeenCalled();
    });

    it('downloads the file after the server accepts the password', async () => {
      /** @type {any} */ (profileApi.exportAccount).mockResolvedValue({
        format: 'ai-career-account-export/1',
      });
      renderPage();
      await userEvent.type(screen.getByLabelText('Confirm your password'), 'my-password');
      await userEvent.click(screen.getByRole('button', { name: 'Download my data' }));
      await waitFor(() =>
        expect(downloadJson).toHaveBeenCalledWith(
          { format: 'ai-career-account-export/1' },
          'account-export.json'
        )
      );
      expect(profileApi.exportAccount).toHaveBeenCalledWith('my-password');
    });

    it('shows a wrong password on the field and downloads nothing', async () => {
      /** @type {any} */ (profileApi.exportAccount).mockRejectedValue(
        apiError(403, 'REAUTH_FAILED')
      );
      renderPage();
      await userEvent.type(screen.getByLabelText('Confirm your password'), 'wrong');
      await userEvent.click(screen.getByRole('button', { name: 'Download my data' }));
      expect(await screen.findByText('That password is not correct.')).toBeInTheDocument();
      expect(screen.getByLabelText('Confirm your password')).toHaveAttribute(
        'aria-invalid',
        'true'
      );
      expect(downloadJson).not.toHaveBeenCalled();
    });
  });

  describe('delete your account', () => {
    async function openDialog() {
      renderPage();
      await userEvent.click(screen.getByRole('button', { name: 'Delete my account…' }));
      return screen.getByRole('dialog', { name: 'Delete your account' });
    }

    it('opens an accessible dialog, puts keyboard focus inside it, and Escape closes it and gives focus back', async () => {
      renderPage();
      const trigger = screen.getByRole('button', { name: 'Delete my account…' });
      await userEvent.click(trigger);
      const dialog = screen.getByRole('dialog', { name: 'Delete your account' });
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog.contains(document.activeElement)).toBe(true);
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => expect(trigger).toHaveFocus());
    });

    it('needs both the password and the word DELETE, and calls nothing without them', async () => {
      const dialog = await openDialog();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
      expect(await within(dialog).findByText('Enter your password')).toBeInTheDocument();
      await userEvent.type(within(dialog).getByLabelText('Your password'), 'my-password');
      await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'delete');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
      expect(
        await within(dialog).findByText('Type DELETE to confirm', { selector: 'p' })
      ).toBeInTheDocument();
      expect(profileApi.deleteAccount).not.toHaveBeenCalled();
    });

    it('deletes, signs the page out and leaves for the home page', async () => {
      /** @type {any} */ (profileApi.deleteAccount).mockResolvedValue({ deleted: true });
      logout.mockResolvedValue(undefined);
      const dialog = await openDialog();
      await userEvent.type(within(dialog).getByLabelText('Your password'), 'my-password');
      await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
      await waitFor(() => expect(navigate).toHaveBeenCalledWith('/', { replace: true }));
      expect(profileApi.deleteAccount).toHaveBeenCalledWith({
        password: 'my-password',
        confirm: 'DELETE',
      });
      expect(logout).toHaveBeenCalled();
    });

    it('can be completed with the keyboard alone', async () => {
      /** @type {any} */ (profileApi.deleteAccount).mockResolvedValue({ deleted: true });
      logout.mockResolvedValue(undefined);
      renderPage();
      screen.getByRole('button', { name: 'Delete my account…' }).focus();
      await userEvent.keyboard('{Enter}');
      const dialog = screen.getByRole('dialog');
      within(dialog).getByLabelText('Your password').focus();
      await userEvent.keyboard('my-password');
      await userEvent.tab();
      expect(within(dialog).getByLabelText('Type DELETE to confirm')).toHaveFocus();
      await userEvent.keyboard('DELETE{Enter}');
      await waitFor(() => expect(profileApi.deleteAccount).toHaveBeenCalled());
    });

    it('shows a wrong password on its field and keeps the dialog open', async () => {
      /** @type {any} */ (profileApi.deleteAccount).mockRejectedValue(
        apiError(403, 'REAUTH_FAILED')
      );
      const dialog = await openDialog();
      await userEvent.type(within(dialog).getByLabelText('Your password'), 'nope');
      await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
      expect(await within(dialog).findByText('That password is not correct.')).toBeInTheDocument();
      expect(logout).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('when the person is the last administrator, names the organizations and deletes nothing', async () => {
      /** @type {any} */ (profileApi.deleteAccount).mockRejectedValue(
        apiError(409, 'LAST_ADMIN', {
          message: 'You are the only administrator of an organization that has other members.',
          details: {
            organizations: [
              { orgId: 'o1', name: 'Acme Hiring', otherMembers: 3 },
              { orgId: 'o2', name: null, otherMembers: 1 },
            ],
          },
        })
      );
      const dialog = await openDialog();
      await userEvent.type(within(dialog).getByLabelText('Your password'), 'my-password');
      await userEvent.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete everything' }));
      const alert = await within(dialog).findByRole('alert');
      expect(alert).toHaveTextContent('only administrator');
      expect(alert).toHaveTextContent('Acme Hiring (3 other members)');
      expect(alert).toHaveTextContent('An organization (1 other member)');
      expect(logout).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
    });
  });
});
