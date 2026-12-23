import { useState } from 'react';
import { m as motion } from 'framer-motion';
import { Mail } from 'lucide-react';
import { Button } from '../../shared/components/Button';
import { Card } from '../../shared/components/Card';
import { Badge } from '../../shared/components/Badge';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { EmptyState } from '../../shared/components/EmptyState';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import { fadeUp } from '../../shared/lib/motion';
import { useAuth } from '../auth/AuthContext';
import { useMyInvites, useAcceptInvite, useDeclineInvite } from './hooks';

const ROLE_LABEL = {
  org_admin: 'Org admin',
  recruiter: 'Recruiter',
  hiring_manager: 'Hiring manager',
  interviewer: 'Interviewer',
};

// The invitations addressed to the signed-in person. Only accepting one makes them a member of that organization.
export function InvitationsPage() {
  const { data, isLoading, isError, refetch } = useMyInvites();
  const accept = useAcceptInvite();
  const decline = useDeclineInvite();
  const { user } = useAuth();
  // The server shows invitations only to a verified address (ADR 0042), so for an unverified one an empty list needs this explanation.
  const unverified = !(/** @type {any} */ (user)?.emailVerified);
  const [declining, setDeclining] = useState(/** @type {any} */ (null));

  if (isLoading) return <Skeleton className="h-40 w-full max-w-2xl mx-auto" />;
  if (isError) return <ErrorState onRetry={refetch} />;
  const invites = data?.items || [];

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Invitations</h1>
        <p className="text-sm text-slate-500 mt-1">
          Organizations that invited you. You join one only when you accept.
        </p>
      </motion.div>

      {invites.length === 0 ? (
        <EmptyState
          icon={Mail}
          title="No invitations"
          description={
            unverified
              ? 'Invitations to your address appear here once you confirm your email. Check your inbox for the confirmation link.'
              : 'When an organization invites you, it shows up here.'
          }
        />
      ) : (
        invites.map((/** @type {any} */ invite) => (
          <Card key={invite.id} className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-medium text-slate-900">{invite.orgName}</p>
              <p className="text-sm text-slate-500">
                {invite.invitedBy ? `${invite.invitedBy} invited you as ` : 'Invited as '}
                <Badge variant="info">
                  {/** @type {any} */ (ROLE_LABEL)[invite.role] || invite.role}
                </Badge>
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Open until {new Date(invite.expiresAt).toLocaleDateString()}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                aria-label={`Decline invitation from ${invite.orgName}`}
                onClick={() => setDeclining(invite)}
              >
                Decline
              </Button>
              <Button
                aria-label={`Accept invitation from ${invite.orgName}`}
                loading={accept.isPending && accept.variables?.id === invite.id}
                onClick={() => accept.mutate(invite)}
              >
                Accept
              </Button>
            </div>
          </Card>
        ))
      )}

      <ConfirmDialog
        open={Boolean(declining)}
        title="Decline this invitation?"
        confirmLabel="Decline invitation"
        cancelLabel="Keep invitation"
        destructive
        loading={decline.isPending}
        onCancel={() => setDeclining(null)}
        onConfirm={() => decline.mutate(declining, { onSettled: () => setDeclining(null) })}
      >
        <p>
          You will not join {declining?.orgName}. They can invite you again later if they want to.
        </p>
      </ConfirmDialog>
    </div>
  );
}
