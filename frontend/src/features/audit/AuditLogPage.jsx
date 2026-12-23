import { useState } from 'react';
import { m as motion } from 'framer-motion';
import { ScrollText } from 'lucide-react';
import { Button } from '../../shared/components/Button';
import { Card } from '../../shared/components/Card';
import { Input } from '../../shared/components/Input';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { EmptyState } from '../../shared/components/EmptyState';
import { fadeUp } from '../../shared/lib/motion';
import { useAuditLog } from './hooks';

// What happened in this organization, newest first: who did what, to what, when. Read-only; administrators only (the server refuses
// anyone else). The metadata is shown as the server sends it.
export function AuditLogPage() {
  const [draft, setDraft] = useState('');
  const [action, setAction] = useState('');
  const { items, isLoading, isError, refetch, hasMore, loadMore, isLoadingMore } =
    useAuditLog(action);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Audit log</h1>
        <p className="text-sm text-slate-500 mt-1">
          Who did what in this organization. Entries cannot be edited or deleted.
        </p>
      </motion.div>

      <form
        className="flex items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setAction(draft.trim());
        }}
      >
        <Input
          id="audit-action"
          label="Filter by action"
          placeholder="member.removed"
          value={draft}
          onChange={(/** @type {any} */ e) => setDraft(e.target.value)}
          className="flex-1"
        />
        <Button type="submit" variant="secondary">
          Apply filter
        </Button>
      </form>

      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : isError ? (
        <ErrorState onRetry={refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="No entries"
          description={action ? 'Nothing matches that action.' : 'Nothing has been recorded yet.'}
        />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-slate-100">
            {items.map((/** @type {any} */ entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3 text-sm"
              >
                <time dateTime={entry.at} className="w-44 shrink-0 text-xs text-slate-400">
                  {new Date(entry.at).toLocaleString()}
                </time>
                <span className="w-36 shrink-0 text-slate-900">{entry.actorName ?? 'Unknown'}</span>
                <span className="font-mono text-xs text-slate-700">{entry.action}</span>
                {entry.targetType && (
                  <span className="text-xs text-slate-500">{entry.targetType}</span>
                )}
                {entry.metadata && (
                  <span className="min-w-0 truncate text-xs text-slate-400">
                    {JSON.stringify(entry.metadata)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {hasMore && (
        <Button variant="secondary" loading={isLoadingMore} onClick={() => loadMore()}>
          Load more
        </Button>
      )}
    </div>
  );
}
