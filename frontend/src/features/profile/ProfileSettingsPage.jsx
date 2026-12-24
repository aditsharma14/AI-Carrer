import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { m as motion } from 'framer-motion';
import {
  profileSchema,
  changeEmailSchema,
  changePasswordSchema,
} from '../../shared/lib/schemas/profile.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { Card, CardHeader } from '../../shared/components/Card';
import { fadeUp } from '../../shared/lib/motion';
import { useAuth } from '../auth/AuthContext';
import { authApi } from '../auth/api';
import { useUpdateProfile, useChangePassword, useRequestEmailChange } from './hooks';

export function ProfileSettingsPage() {
  const { user, logout } = useAuth();
  const updateProfile = useUpdateProfile();
  const changePassword = useChangePassword();
  const requestEmailChange = useRequestEmailChange();
  // The address a link was last sent to: the email only changes when that link is opened, so say so until then.
  const [pendingEmail, setPendingEmail] = useState(/** @type {string | null} */ (null));

  // The name and email as last saved: what "changed" is measured against.
  const [saved, setSaved] = useState(
    /** @type {Record<string, any>} */ ({
      name: /** @type {any} */ (user)?.name || '',
    })
  );

  const profileForm = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(profileSchema)),
      defaultValues: {
        name: /** @type {any} */ (user)?.name || '',
      },
    })
  );

  const emailForm = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(changeEmailSchema)),
      defaultValues: { newEmail: '', currentPassword: '' },
    })
  );

  const passwordForm = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(changePasswordSchema)),
      defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
    })
  );

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Profile Settings</h1>
        <p className="text-sm text-slate-500 mt-1">Manage your personal account details.</p>
      </motion.div>

      <Card>
        <CardHeader title="Profile" />
        <form
          onSubmit={profileForm.handleSubmit((values) => {
            // Only what changed: a form that was open for a while must not put back a value it never touched.
            const changed = Object.fromEntries(
              Object.entries(values).filter(([key, value]) => value !== saved[key])
            );
            if (Object.keys(changed).length === 0 || updateProfile.isPending) return;
            updateProfile.mutate(changed, {
              onSuccess: () => {
                setSaved((previous) => ({ ...previous, ...changed }));
              },
            });
          })}
          className="space-y-4"
        >
          <Input
            label="Name"
            error={profileForm.formState.errors.name?.message}
            {...profileForm.register('name')}
          />
          <div className="flex justify-end">
            <Button type="submit" loading={updateProfile.isPending}>
              Save changes
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader title="Email address" />
        <p className="mb-4 text-sm text-slate-600">
          You sign in with <strong className="break-all">{/** @type {any} */ (user)?.email}</strong>
          . To change it, enter the new address and your password. We send a link to the new
          address; your email stays as it is until you open it, and every device is then signed out.
        </p>
        <form
          onSubmit={emailForm.handleSubmit((values) => {
            if (requestEmailChange.isPending) return;
            requestEmailChange.mutate(values, {
              onSuccess: () => {
                setPendingEmail(values.newEmail);
                emailForm.reset();
              },
            });
          })}
          className="space-y-4"
        >
          <Input
            id="newEmail"
            label="New email address"
            type="email"
            autoComplete="email"
            error={emailForm.formState.errors.newEmail?.message}
            {...emailForm.register('newEmail')}
          />
          <Input
            id="emailChangePassword"
            label="Your password"
            type="password"
            autoComplete="current-password"
            error={emailForm.formState.errors.currentPassword?.message}
            {...emailForm.register('currentPassword')}
          />
          {pendingEmail && (
            <p role="status" className="text-sm text-emerald-700">
              We sent a link to <strong className="break-all">{pendingEmail}</strong>. Open it to
              finish. Until then you keep signing in with your current email.
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" loading={requestEmailChange.isPending}>
              Send confirmation link
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader title="Change password" />
        <form
          onSubmit={passwordForm.handleSubmit((values) => {
            // Every session ended on the server, so leave this one too.
            changePassword.mutate(values, {
              onSuccess: () => {
                passwordForm.reset();
                /** @type {any} */ (logout)();
              },
            });
          })}
          className="space-y-4"
        >
          <Input
            label="Current password"
            type="password"
            error={passwordForm.formState.errors.currentPassword?.message}
            {...passwordForm.register('currentPassword')}
          />
          <Input
            label="New password"
            type="password"
            error={passwordForm.formState.errors.newPassword?.message}
            {...passwordForm.register('newPassword')}
          />
          <Input
            label="Confirm new password"
            type="password"
            error={passwordForm.formState.errors.confirmPassword?.message}
            {...passwordForm.register('confirmPassword')}
          />
          <div className="flex justify-end">
            <Button type="submit" loading={changePassword.isPending}>
              Update password
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader title="Sessions" />
        <p className="mb-4 text-sm text-slate-500">
          Signed in on a device you no longer use, or think someone else has your session? End every
          session, including this one.
        </p>
        <div className="flex justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={async () => {
              await authApi.logoutEverywhere().catch(() => {});
              await /** @type {any} */ (logout)();
            }}
          >
            Log out of all devices
          </Button>
        </div>
      </Card>
    </div>
  );
}
