import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { reportMutationError } from '../../app/queryClient';
import { m as motion } from 'framer-motion';
import { exportAccountSchema, deleteAccountSchema } from '../../shared/lib/schemas/profile.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { Card, CardHeader } from '../../shared/components/Card';
import { Modal } from '../../shared/components/Modal';
import { fadeUp } from '../../shared/lib/motion';
import { useAuth } from '../auth/AuthContext';
import { authApi } from '../auth/api';
import { profileApi } from '../profile/api';
import { downloadJson } from './downloadJson';

const WRONG_PASSWORD = 'That password is not correct.';

// Email verification, a download of everything we hold about you, and account deletion (AUTH-01, DATA-02).
// Download and deletion both ask for the password again: a stolen session must not be enough to read or destroy an account.
export function AccountSettingsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [verificationMessage, setVerificationMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteProblem, setDeleteProblem] = useState(/** @type {any} */ (null)); // { message, organizations? }

  const exportForm = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(exportAccountSchema)),
      defaultValues: { password: '' },
    })
  );
  const deleteForm = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(deleteAccountSchema)),
      defaultValues: { password: '', confirm: '' },
    })
  );

  async function resendVerification() {
    setSending(true);
    setVerificationMessage('');
    try {
      const result = await authApi.resendVerification();
      setVerificationMessage(
        result.alreadyVerified
          ? 'Your email is already confirmed.'
          : 'Verification email sent. Open the link in it to confirm your address.'
      );
    } catch (err) {
      setVerificationMessage(
        /** @type {any} */ (err).status === 429
          ? 'A verification email was sent recently. Check your inbox, or try again in an hour.'
          : 'We could not send that just now. Please try again.'
      );
    } finally {
      setSending(false);
    }
  }

  async function onExport(/** @type {any} */ { password }) {
    try {
      const data = await profileApi.exportAccount(password);
      downloadJson(data, 'account-export.json');
      exportForm.reset();
      toast.success('Your data has been downloaded');
    } catch (err) {
      if (/** @type {any} */ (err).code === 'REAUTH_FAILED')
        exportForm.setError('password', { message: WRONG_PASSWORD });
      else reportMutationError(err, {}); // a direct call, not a mutation: same wording as every other failed save
    }
  }

  async function onDelete(/** @type {any} */ { password, confirm }) {
    setDeleteProblem(null);
    try {
      await profileApi.deleteAccount({ password, confirm });
      setDeleteOpen(false);
      await /** @type {any} */ (logout)(); // the server already ended every session; this clears the page's own state
      toast.success('Your account and data have been deleted');
      navigate('/', { replace: true });
    } catch (err) {
      if (/** @type {any} */ (err).code === 'REAUTH_FAILED')
        deleteForm.setError('password', { message: WRONG_PASSWORD });
      else if (/** @type {any} */ (err).code === 'LAST_ADMIN')
        setDeleteProblem({
          message: /** @type {any} */ (err).message,
          organizations: /** @type {any} */ (err).details?.organizations || [],
        });
      else
        setDeleteProblem({
          message:
            /** @type {any} */ (err).message ||
            'Could not delete the account. Nothing was deleted.',
          organizations: [],
        });
    }
  }

  function closeDelete() {
    setDeleteOpen(false);
    setDeleteProblem(null);
    deleteForm.reset();
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Account &amp; data</h1>
        <p className="mt-1 text-sm text-slate-500">
          Confirm your email, download your data, or delete your account.
        </p>
      </motion.div>

      <Card>
        <CardHeader title="Email address" />
        <p className="text-sm text-slate-700">
          <span className="font-medium">{/** @type {any} */ (user)?.email}</span>{' '}
          {
            /** @type {any} */ (user)?.emailVerified ? (
              <span className="text-emerald-700">(confirmed)</span>
            ) : (
              <span className="text-amber-700">(not confirmed yet)</span>
            )
          }
        </p>
        {!(/** @type {any} */ (user)?.emailVerified) && (
          <div className="mt-3 flex items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={resendVerification}
              loading={sending}
            >
              Send verification email
            </Button>
          </div>
        )}
        <p role="status" className="mt-2 text-sm text-slate-600">
          {verificationMessage}
        </p>
      </Card>

      <Card>
        <CardHeader
          title="Download your data"
          description="Everything we hold about you as one JSON file: your account, resumes, applications, coaching and interview history, and activity log."
        />
        <form onSubmit={exportForm.handleSubmit(onExport)} className="space-y-4" noValidate>
          <Input
            id="export-password"
            label="Confirm your password"
            type="password"
            autoComplete="current-password"
            error={exportForm.formState.errors.password?.message}
            {...exportForm.register('password')}
          />
          <div className="flex justify-end">
            <Button type="submit" loading={exportForm.formState.isSubmitting}>
              Download my data
            </Button>
          </div>
        </form>
      </Card>

      <Card className="border-rose-200">
        <CardHeader
          title="Delete your account"
          description="Permanently deletes your account, your resumes and their embeddings, your applications and your history. This cannot be undone."
        />
        <div className="flex justify-end">
          <Button type="button" variant="destructive" onClick={() => setDeleteOpen(true)}>
            Delete my account…
          </Button>
        </div>
      </Card>

      <Modal open={deleteOpen} onClose={closeDelete} title="Delete your account">
        <form onSubmit={deleteForm.handleSubmit(onDelete)} className="space-y-4" noValidate>
          <p className="text-sm text-slate-600">
            Everything described above is deleted at once. If you are the only member of an
            organization, the organization, its jobs and its applications are deleted with you.
          </p>
          <Input
            id="delete-password"
            label="Your password"
            type="password"
            autoComplete="current-password"
            error={deleteForm.formState.errors.password?.message}
            {...deleteForm.register('password')}
          />
          <Input
            id="delete-confirm"
            label="Type DELETE to confirm"
            autoComplete="off"
            error={deleteForm.formState.errors.confirm?.message}
            {...deleteForm.register('confirm')}
          />
          {deleteProblem && (
            <div role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
              <p>{/** @type {any} */ (deleteProblem).message}</p>
              {
                /** @type {any} */ (deleteProblem).organizations.length > 0 && (
                  <ul className="mt-2 list-disc pl-5">
                    {
                      /** @type {any} */ (deleteProblem).organizations.map(
                        (/** @type {any} */ o) => (
                          <li key={o.orgId}>
                            {o.name || 'An organization'} ({o.otherMembers} other{' '}
                            {o.otherMembers === 1 ? 'member' : 'members'})
                          </li>
                        )
                      )
                    }
                  </ul>
                )
              }
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={closeDelete}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" loading={deleteForm.formState.isSubmitting}>
              Delete everything
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
