import { useQuery } from '@tanstack/react-query';
import { m as motion } from 'framer-motion';
import { MessageSquareText } from 'lucide-react';
import { Card } from '../../shared/components/Card';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { EmptyState } from '../../shared/components/EmptyState';
import { fadeUp } from '../../shared/lib/motion';
import { useOrg } from '../organizations/OrgContext';
import { feedbackApi } from './api';

// The notes people left through the feedback button in this organization. Administrators only (the server refuses everyone else).
export function FeedbackListPage() {
  const { activeOrgId } = useOrg();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['org', activeOrgId, 'feedback'],
    queryFn: feedbackApi.list,
  });
  const items = data?.items ?? [];

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Feedback</h1>
        <p className="text-sm text-slate-500 mt-1">Notes people left from inside the app.</p>
      </motion.div>
      {isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : isError ? (
        <ErrorState onRetry={refetch} />
      ) : items.length === 0 ? (
        <EmptyState icon={MessageSquareText} title="No feedback yet" />
      ) : (
        items.map((/** @type {any} */ note) => (
          <Card key={note.id} className="space-y-1">
            <p className="text-sm text-slate-900">{note.message}</p>
            <p className="flex flex-wrap gap-x-4 text-xs text-slate-400">
              <time dateTime={note.createdAt}>{new Date(note.createdAt).toLocaleDateString()}</time>
              {note.rating && <span>{note.rating} / 5</span>}
              {note.page && <span>{note.page}</span>}
            </p>
          </Card>
        ))
      )}
    </div>
  );
}
