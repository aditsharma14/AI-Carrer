import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { m as motion } from 'framer-motion';
import { Search } from 'lucide-react';
import { Badge } from '../../shared/components/Badge';
import { Button } from '../../shared/components/Button';
import { Card } from '../../shared/components/Card';
import { Input } from '../../shared/components/Input';
import { FilterSelect } from '../../shared/components/FilterSelect';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { EmptyState } from '../../shared/components/EmptyState';
import { fadeUp } from '../../shared/lib/motion';
import { STATUS_LABEL, STATUS_VARIANT } from '../pipeline/transitions';
import { useJobs } from '../jobs/hooks';
import { candidateSearchApi } from './api';

// Search the people who applied to this organization, by what is in their resumes (ADR 0033). Only candidates who applied here are ever
// searched; the server enforces that. The answer says when the meaning-based half was unavailable and only keywords were used.
export function CandidateSearchPage() {
  const [draft, setDraft] = useState('');
  const [jobId, setJobId] = useState('');
  const [submitted, setSubmitted] = useState(
    /** @type {{ q: string, jobId: string } | null} */ (null)
  );
  const { items: allJobs } = useJobs({});
  // Only a job people can have applied to: nobody can apply to a draft, so searching one finds no one (S-5).
  const jobs = allJobs.filter((/** @type {any} */ j) => j.status !== 'draft');
  const result = useQuery({
    queryKey: ['candidate-search', submitted],
    queryFn: () => candidateSearchApi.search(/** @type {any} */ (submitted)),
    enabled: Boolean(submitted),
  });
  const items = result.data?.items ?? [];

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Search candidates</h1>
        <p className="text-sm text-slate-500 mt-1">
          Find people who applied to you by skills or experience, for example &ldquo;node.js
          backend&rdquo;.
        </p>
      </motion.div>

      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim().length >= 2) setSubmitted({ q: draft.trim(), jobId });
        }}
      >
        <Input
          id="candidate-search"
          label="Search candidates"
          value={draft}
          onChange={(/** @type {any} */ e) => setDraft(e.target.value)}
          className="flex-1 min-w-48"
        />
        <FilterSelect
          ariaLabel="Only this job"
          label="Any job"
          value={jobId}
          onChange={setJobId}
          options={jobs.map((/** @type {any} */ j) => ({ value: j.id, label: j.title }))}
        />
        <Button type="submit" disabled={draft.trim().length < 2}>
          Search
        </Button>
      </form>

      {result.isFetching && <Skeleton className="h-32 w-full" />}
      {result.isError && <ErrorState onRetry={result.refetch} />}
      {result.data?.degraded && (
        <p role="status" className="text-sm text-amber-700">
          Search by meaning is unavailable right now, so these results use keywords only.
        </p>
      )}
      {result.data?.olderLeftOut > 0 && !result.isFetching && (
        <p role="status" className="text-sm text-amber-700">
          Searched the newest {result.data.searched} applicants. {result.data.olderLeftOut} older{' '}
          {result.data.olderLeftOut === 1 ? 'application was' : 'applications were'} left out.
          Choose a job to search the applicants of that job.
        </p>
      )}
      {result.data && !result.isFetching && items.length === 0 && (
        <EmptyState icon={Search} title="No candidates match" description="Try other words." />
      )}
      {!result.isFetching &&
        items.map((/** @type {any} */ item) => (
          <Card key={item.applicationId} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                to={`/app/candidates/${item.candidateId}?jobId=${item.jobId}`}
                className="font-medium text-slate-900 hover:underline"
              >
                {item.name}
              </Link>
              <Badge variant={/** @type {any} */ (STATUS_VARIANT)[item.status] || 'neutral'}>
                {/** @type {any} */ (STATUS_LABEL)[item.status] || item.status}
              </Badge>
            </div>
            {item.matchedSkills.length > 0 && (
              <p className="flex flex-wrap gap-1.5">
                {item.matchedSkills.map((/** @type {string} */ skill) => (
                  <Badge key={skill} variant="info">
                    {skill}
                  </Badge>
                ))}
              </p>
            )}
            {item.resumeFlagged && (
              <p className="text-xs text-amber-700">This resume was flagged as suspicious.</p>
            )}
          </Card>
        ))}
    </div>
  );
}
