import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { m as motion } from 'framer-motion';
import {
  Users,
  Sparkles,
  MapPin,
  Loader2,
  CheckCircle2,
  Pencil,
  Send,
  Lock,
  RotateCcw,
} from 'lucide-react';
import { Badge } from '../../shared/components/Badge';
import { Button } from '../../shared/components/Button';
import { Card } from '../../shared/components/Card';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { fadeUp } from '../../shared/lib/motion';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import { useJob, useTriggerMatching, useUpdateJob } from './hooks';
import { useOrg } from '../organizations/OrgContext';
import { useAuth } from '../auth/AuthContext';
import { can } from '../../shared/access/access';

const STATUS_VARIANT = { open: 'success', draft: 'neutral', closed: 'danger' };

export function JobPostingDetailPage() {
  const { jobId } = useParams();
  const { data: job, isLoading, isError, refetch } = useJob(jobId);
  const matching = useTriggerMatching(jobId);
  const update = useUpdateJob(jobId);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const { role } = useOrg();
  const { user } = useAuth();

  if (isLoading) return <Skeleton className="h-64 w-full max-w-3xl mx-auto" />;
  if (isError || !job) return <ErrorState onRetry={refetch} />;

  // Edit, publish, close and reopen are one operation, and the server allows it to the person who made the job or an administrator (P2-09).
  const mayEdit = can(role, 'job.edit', {
    userId: /** @type {any} */ (user)?.id,
    ownerId: job.createdBy,
  });
  const mayMatch = can(role, 'candidate.match');

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <motion.div
        variants={fadeUp}
        initial="hidden"
        animate="show"
        className="flex items-start justify-between gap-3"
      >
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 break-words">
            {job.title}
          </h1>
          <p className="text-sm text-slate-500 mt-1 flex items-center gap-1">
            <MapPin size={13} /> {job.location || 'Remote'} · {job.applicantCount ?? 0}{' '}
            {job.applicantCount === 1 ? 'applicant' : 'applicants'}
          </p>
        </div>
        <Badge variant={/** @type {any} */ (STATUS_VARIANT)[job.status]}>{job.status}</Badge>
      </motion.div>

      <Card className="text-sm text-slate-700 whitespace-pre-line break-words leading-relaxed">
        {job.description}
      </Card>

      {mayEdit && (
        <div className="flex flex-wrap gap-3">
          <Button as={Link} to={`/app/jobs/${jobId}/edit`} variant="secondary">
            <Pencil size={15} /> Edit
          </Button>
          {job.status === 'draft' && (
            <Button loading={update.isPending} onClick={() => update.mutate({ status: 'open' })}>
              <Send size={15} /> Publish
            </Button>
          )}
          {job.status === 'open' && (
            <Button variant="secondary" onClick={() => setConfirmingClose(true)}>
              <Lock size={15} /> Close job
            </Button>
          )}
          {job.status === 'closed' && (
            <Button
              variant="secondary"
              loading={update.isPending}
              onClick={() => update.mutate({ status: 'open' })}
            >
              <RotateCcw size={15} /> Reopen job
            </Button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmingClose}
        title="Close this job?"
        confirmLabel="Close job"
        loading={update.isPending}
        onCancel={() => setConfirmingClose(false)}
        onConfirm={() =>
          update.mutate({ status: 'closed' }, { onSettled: () => setConfirmingClose(false) })
        }
      >
        <p>Job seekers will no longer see it and can send no new applications.</p>
        <p>
          Existing applications stay: you can still review them and move them through the stages.
          You can reopen the job later.
        </p>
      </ConfirmDialog>

      <div className="flex flex-wrap gap-3">
        {mayMatch && (
          <Button onClick={() => matching.trigger()} loading={matching.isLoading}>
            <Sparkles size={15} /> Run candidate matching
          </Button>
        )}
        <Button as={Link} to={`/app/candidates?jobId=${jobId}`} variant="secondary">
          <Users size={15} /> View ranked candidates
        </Button>
        <Button as={Link} to={`/app/interview-generator?jobId=${jobId}`} variant="secondary">
          Generate interview questions
        </Button>
      </div>

      {matching.isPolling && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          <Loader2 size={15} className="animate-spin text-slate-400" />
          Matching candidates against this role — this can take a moment.
        </div>
      )}
      {matching.result && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <CheckCircle2 size={15} />
          Matching complete —{' '}
          <Link
            to={`/app/candidates?jobId=${jobId}`}
            className="font-medium underline underline-offset-2"
          >
            view results
          </Link>
          .
        </div>
      )}
    </div>
  );
}
