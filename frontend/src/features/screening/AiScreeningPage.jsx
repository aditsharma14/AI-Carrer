import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { m as motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { Button } from '../../shared/components/Button';
import { FilterSelect } from '../../shared/components/FilterSelect';
import { Badge } from '../../shared/components/Badge';
import { ErrorState } from '../../shared/components/ErrorState';
import { DataTable } from '../../shared/components/DataTable';
import { Pagination } from '../../shared/components/Pagination';
import { EmptyState } from '../../shared/components/EmptyState';
import { Users } from 'lucide-react';
import { fadeUp } from '../../shared/lib/motion';
import { useJobs } from '../jobs/hooks';
import { useRankedCandidates, useCandidateSummary } from '../candidate-ranking/hooks';

// Not a 12th AI service — same pattern as CareerRoadmapPage: a workflow view
// that synthesizes existing AI output (Job Matcher's scores, the Candidate
// Summary Generator) into a triage list, rather than a new backend service
// for what is really "Candidate Ranker + a verdict threshold."
function verdict(/** @type {any} */ score) {
  if (score >= 80) return { label: 'Strong fit', variant: 'success' };
  if (score >= 60) return { label: 'Possible fit', variant: 'warning' };
  return { label: 'Not a fit', variant: 'danger' };
}

export function AiScreeningPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const jobId = searchParams.get('jobId') || '';
  const { items: jobs, isError: jobsError, refetch: refetchJobs } = useJobs({ status: 'open' });
  const {
    items: candidates,
    isLoading,
    isError,
    refetch,
    hasMore,
    loadMore,
    isLoadingMore,
  } = useRankedCandidates(jobId);
  const summary = useCandidateSummary(jobId);
  const [summarized, setSummarized] = useState({});

  function generateSummary(/** @type {any} */ candidateId) {
    summary.mutate(candidateId, {
      onSuccess: (data) => setSummarized((prev) => ({ ...prev, [candidateId]: data.summary })),
    });
  }

  const columns = [
    {
      key: 'name',
      header: 'Candidate',
      render: (/** @type {any} */ c) => (
        <Link
          to={`/app/candidates/${c.id}?jobId=${jobId}`}
          className="font-medium text-slate-900 hover:text-indigo-600"
        >
          {c.name}
        </Link>
      ),
    },
    {
      key: 'verdict',
      header: 'AI verdict',
      render: (/** @type {any} */ c) => {
        const v = verdict(c.score);
        return <Badge variant={v.variant}>{v.label}</Badge>;
      },
    },
    { key: 'score', header: 'Score', render: (/** @type {any} */ c) => `${c.score}%` },
    {
      key: 'summary',
      header: 'AI summary',
      render: (/** @type {any} */ c) =>
        /** @type {any} */ (summarized)[c.id] ? (
          <span className="text-slate-600 line-clamp-2 max-w-xs inline-block">
            {/** @type {any} */ (summarized)[c.id]}
          </span>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => generateSummary(c.id)}
            loading={summary.isPending}
          >
            <Sparkles size={13} /> Generate
          </Button>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">AI Screening</h1>
        <p className="text-sm text-slate-500 mt-1">
          Triage applicants by AI match score before a human review pass.
        </p>
      </motion.div>

      <FilterSelect
        label="Select a job"
        value={jobId}
        onChange={(/** @type {any} */ v) => setSearchParams(v ? { jobId: v } : {})}
        options={jobs.map((/** @type {any} */ j) => ({ value: j.id, label: j.title }))}
      />

      {jobsError && <ErrorState title="Couldn't load your jobs" onRetry={refetchJobs} />}

      {!jobId && !jobsError && <EmptyState icon={Users} title="Select a job to start screening" />}

      {jobId && (
        <DataTable
          columns={columns}
          data={candidates}
          isLoading={isLoading}
          error={isError}
          onRetry={refetch}
        />
      )}
      {jobId && <Pagination hasMore={hasMore} loadMore={loadMore} isLoadingMore={isLoadingMore} />}
    </div>
  );
}
