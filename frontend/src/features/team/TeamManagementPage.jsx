import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod/mini';
import { m as motion } from 'framer-motion';
import { useState } from 'react';
import { UserMinus, X } from 'lucide-react';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { FilterSelect } from '../../shared/components/FilterSelect';
import { Card, CardHeader } from '../../shared/components/Card';
import { Badge } from '../../shared/components/Badge';
import { DataTable } from '../../shared/components/DataTable';
import { fadeUp } from '../../shared/lib/motion';
import { useOrg } from '../organizations/OrgContext';
import { can } from '../../shared/access/access';
import { useAuth } from '../auth/AuthContext';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import {
  useOrgMembers,
  useInviteMember,
  useRemoveMember,
  useChangeMemberRole,
  useOrgInvites,
  useCancelInvite,
} from '../organizations/hooks';

const inviteSchema = z.object({
  email: z.email('Enter a valid email'),
  role: z.enum(['recruiter', 'hiring_manager', 'org_admin']),
});

const ROLE_OPTIONS = [
  { value: 'recruiter', label: 'Recruiter' },
  { value: 'hiring_manager', label: 'Hiring Manager' },
  { value: 'org_admin', label: 'Org Admin' },
];

// The interviewer role is not offered any more (nothing assigns an interviewer to a candidate yet, docs/TECHNICAL_DEBT.md), but people who
// already have it keep it, so it is still named.
const ROLE_LABEL = /** @type {Record<string, string>} */ ({
  ...Object.fromEntries(ROLE_OPTIONS.map((o) => [o.value, o.label])),
  interviewer: 'Interviewer',
});
const optionsFor = (/** @type {string} */ current) =>
  ROLE_LABEL[current] && !ROLE_OPTIONS.some((o) => o.value === current)
    ? [...ROLE_OPTIONS, { value: current, label: ROLE_LABEL[current] }]
    : ROLE_OPTIONS;

export function TeamManagementPage() {
  const { role: myRole } = useOrg();
  // What this role may do comes from the shared table, so a button that would answer 403 is not there (P2-09).
  const canInvite = can(myRole, 'team.invite');
  const canChangeRole = can(myRole, 'team.changeRole');
  const canRemove = can(myRole, 'team.remove');
  const canCancelInvite = can(myRole, 'invite.cancel');
  const { data: members, isLoading, isError, refetch } = useOrgMembers();
  const invite = useInviteMember();
  const removeMember = useRemoveMember();
  const changeRole = useChangeMemberRole();
  const { data: invites } = useOrgInvites();
  const cancelInvite = useCancelInvite();
  const [cancelling, setCancelling] = useState(/** @type {any} */ (null));
  // The pending invitations a member sent: they are withdrawn when that member is demoted from administrator or removed (server rule, ADR 0041).
  const sentBy = (/** @type {any} */ member) =>
    (invites?.items ?? []).filter(
      (/** @type {any} */ i) => member && String(i.invitedById) === String(member.id)
    ).length;
  const withdrawNote = (/** @type {number} */ n) =>
    `${n} pending invitation${n === 1 ? '' : 's'} they sent will be withdrawn.`;
  const [removing, setRemoving] = useState(/** @type {any} */ (null));
  // A role chosen in a select but not yet confirmed: the member as listed (so the role they have now) and the role picked.
  const [changing, setChanging] = useState(/** @type {any} */ (null));
  // A role chosen in a member's select but not applied yet. Moving through the options (arrow keys, a screen reader) only changes this; a
  // button then asks for the confirmation, so no dialog opens on every option (P2-17).
  const [picked, setPicked] = useState(/** @type {Record<string, string>} */ ({}));
  const unpick = (/** @type {any} */ member) =>
    setPicked((all) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => id !== member.membershipId))
    );
  const { user: me } = useAuth();

  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
    reset,
  } = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(inviteSchema)),
      defaultValues: { email: '', role: 'recruiter' },
    })
  );

  function onInvite(/** @type {any} */ values) {
    invite.mutate(values, { onSuccess: () => reset() });
  }

  const columns = [
    { key: 'name', header: 'Name', render: (/** @type {any} */ m) => m.name },
    { key: 'email', header: 'Email', render: (/** @type {any} */ m) => m.email },
    {
      key: 'role',
      header: 'Role',
      render: (/** @type {any} */ m) =>
        canChangeRole ? (
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect
              ariaLabel={`Role of ${m.name}`}
              value={picked[m.membershipId] ?? m.role}
              options={optionsFor(m.role)}
              onChange={(/** @type {string} */ role) =>
                role === m.role
                  ? unpick(m)
                  : setPicked((all) => ({ ...all, [m.membershipId]: role }))
              }
            />
            {picked[m.membershipId] && (
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Change role of ${m.name}`}
                onClick={() => setChanging({ member: m, role: picked[m.membershipId] })}
              >
                Change role
              </Button>
            )}
          </div>
        ) : (
          <Badge variant="info">{m.role.replace('_', ' ')}</Badge>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (/** @type {any} */ m) => (
        <Badge variant={m.status === 'active' ? 'success' : 'neutral'}>{m.status}</Badge>
      ),
    },
    ...(canRemove
      ? [
          {
            key: 'actions',
            header: '',
            render: (/** @type {any} */ m) => (
              <button
                onClick={() => setRemoving(m)}
                aria-label={`Remove ${m.name}`}
                className="rounded-md p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
              >
                <UserMinus size={15} />
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Team</h1>
        <p className="text-sm text-slate-500 mt-1">Manage who has access to this organization.</p>
      </motion.div>

      {canInvite && (
        <Card>
          <CardHeader title="Invite a teammate" />
          <form onSubmit={handleSubmit(onInvite)} className="flex flex-col sm:flex-row gap-3">
            <Input
              aria-label="Email address to invite"
              placeholder="email@company.com"
              error={errors.email?.message}
              className="flex-1"
              {...register('email')}
            />
            <Controller
              control={control}
              name="role"
              render={({ field }) => (
                <FilterSelect
                  ariaLabel="Role for the invitation"
                  value={field.value}
                  onChange={field.onChange}
                  options={ROLE_OPTIONS}
                />
              )}
            />
            <Button type="submit" loading={invite.isPending}>
              Send invite
            </Button>
          </form>
        </Card>
      )}

      <DataTable
        columns={columns}
        data={members}
        isLoading={isLoading}
        error={isError}
        onRetry={refetch}
      />

      {canCancelInvite && invites?.items?.length > 0 && (
        <Card>
          <CardHeader title="Pending invitations" />
          <ul className="divide-y divide-slate-100">
            {invites.items.map((/** @type {any} */ invite) => (
              <li
                key={invite.id}
                className="flex items-center justify-between gap-3 py-2.5 text-sm"
              >
                <span className="min-w-0 truncate text-slate-900">{invite.email}</span>
                <span className="flex items-center gap-3">
                  <Badge variant="info">{invite.role.replace('_', ' ')}</Badge>
                  <span className="text-xs text-slate-400">
                    until {new Date(invite.expiresAt).toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    aria-label={`Cancel invitation to ${invite.email}`}
                    onClick={() => setCancelling(invite)}
                    className="rounded-md p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                  >
                    <X size={15} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(changing)}
        title="Change this role?"
        confirmLabel="Change role"
        destructive={changing?.member.role === 'org_admin'}
        loading={changeRole.isPending}
        onCancel={() => {
          if (changing) unpick(changing.member);
          setChanging(null);
        }}
        onConfirm={() => {
          if (changeRole.isPending) return;
          const { member, role } = changing;
          unpick(member);
          setChanging(null);
          // expectedRole: the role the administrator saw, so a change made by someone else meanwhile is refused instead of overwritten.
          changeRole.mutate({ membershipId: member.membershipId, role, expectedRole: member.role });
        }}
      >
        {changing && (
          <>
            <p>
              Change {changing.member.name} from{' '}
              {ROLE_LABEL[changing.member.role] ?? changing.member.role} to{' '}
              {ROLE_LABEL[changing.role] ?? changing.role}? It applies on their next request.
            </p>
            {changing.member.role === 'org_admin' && (
              <p className="font-medium text-rose-700">
                {changing.member.name} will no longer be able to manage the team, settings or jobs
                of others as an administrator.
              </p>
            )}
            {changing.member.role === 'org_admin' && sentBy(changing.member) > 0 && (
              <p className="font-medium text-rose-700">{withdrawNote(sentBy(changing.member))}</p>
            )}
            {String(changing.member.id) === String(/** @type {any} */ (me)?.id) && (
              <p className="font-medium text-rose-700">
                This is your own role. You may not be able to change it back.
              </p>
            )}
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(removing)}
        title="Remove this member?"
        confirmLabel="Remove member"
        cancelLabel="Keep member"
        destructive
        loading={removeMember.isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={() =>
          removeMember.mutate(removing.membershipId, { onSettled: () => setRemoving(null) })
        }
      >
        <p>
          {removing?.name} loses access to this organization at once. They can be invited again
          later.
        </p>
        {sentBy(removing) > 0 && (
          <p className="font-medium text-rose-700">{withdrawNote(sentBy(removing))}</p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(cancelling)}
        title="Cancel this invitation?"
        confirmLabel="Cancel invitation"
        cancelLabel="Keep invitation"
        destructive
        loading={cancelInvite.isPending}
        onCancel={() => setCancelling(null)}
        onConfirm={() =>
          cancelInvite.mutate(cancelling.id, { onSettled: () => setCancelling(null) })
        }
      >
        <p>
          {cancelling?.email} will no longer be able to join with this invitation. You can invite
          them again later.
        </p>
      </ConfirmDialog>
    </div>
  );
}
