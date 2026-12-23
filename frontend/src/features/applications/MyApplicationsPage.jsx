import { useState } from 'react';
import { Link } from 'react-router-dom';
import { m as motion } from 'framer-motion';
import { ClipboardList } from 'lucide-react';
import { Button } from '../../shared/components/Button';
import { Card } from '../../shared/components/Card';
import { Badge } from '../../shared/components/Badge';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { EmptyState } from '../../shared/components/EmptyState';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import { fadeUp } from '../../shared/lib/motion';
import { STATUS_LABEL, STATUS_VARIANT } from '../pipeline/transitions';
import { useMyApplications, useWithdrawApplication } from './hooks';

const label = (/** @type {string} */ status) => /** @type {any} */ (STATUS_LABEL)[status] || status;

// The signed-in seeker's own applications: where each stands, how it got there, and a way to withdraw (ADR 0038).
export function MyApplicationsPage() {
  const { items, isLoading, isError, refetch, hasMore, loadMore, isLoadingMore } =
    useMyApplications();
  const withdraw = useWithdrawApplication();
  const [withdrawing, setWithdrawing] = useState(/** @type {any} */ (null));

  if (isLoading) return <Skeleton className="h-40 w-full max-w-3xl mx-auto" />;
  if (isError) return <ErrorState onRetry={refetch} />;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">My applications</h1>
        <p className="text-sm text-slate-500 mt-1">
          Where each application stands. You can withdraw one until it is hired or rejected.
        </p>
      </motion.div>

      {items.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No applications yet"
          description="Jobs you apply to show up here."
        />
      ) : (
        items.map((/** @type {any} */ application) => (
          <Card key={application.id} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <Link
                  to={`/app/job-matching/${application.jobId}`}
                  className="font-medium text-slate-900 hover:underline"
                >
                  {application.jobTitle}
                </Link>
                <p className="text-sm text-slate-500">
                  {application.location ? `${application.location} · ` : ''}Applied{' '}
                  {new Date(application.appliedAt).toLocaleDateString()}
                  {application.jobStatus === 'closed' ? ' · job closed' : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={/** @type {any} */ (STATUS_VARIANT)[application.status]}>
                  {label(application.status)}
                </Badge>
                {application.canWithdraw && (
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Withdraw application to ${application.jobTitle}`}
                    onClick={() => setWithdrawing(application)}
                  >
                    Withdraw
                  </Button>
                )}
              </div>
            </div>
            <ol
              aria-label={`History of ${application.jobTitle}`}
              className="space-y-1 border-l border-slate-200 pl-3 text-xs text-slate-500"
            >
              {application.statusHistory.map(
                (/** @type {any} */ entry, /** @type {number} */ i) => (
                  <li key={i}>
                    {label(entry.to)} · {new Date(entry.at).toLocaleDateString()}
                  </li>
                )
              )}
            </ol>
          </Card>
        ))
      )}

      {hasMore && (
        <Button variant="secondary" loading={isLoadingMore} onClick={() => loadMore()}>
          Load more
        </Button>
      )}

      <ConfirmDialog
        open={Boolean(withdrawing)}
        title="Withdraw this application?"
        confirmLabel="Withdraw application"
        cancelLabel="Keep application"
        destructive
        loading={withdraw.isPending}
        onCancel={() => setWithdrawing(null)}
        onConfirm={() => withdraw.mutate(withdrawing.id, { onSettled: () => setWithdrawing(null) })}
      >
        <p>
          The recruiter stops seeing you for {withdrawing?.jobTitle}. If the job is still open you
          can apply again later.
        </p>
      </ConfirmDialog>
    </div>
  );
}
