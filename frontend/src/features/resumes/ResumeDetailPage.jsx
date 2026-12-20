import { Link, useNavigate, useParams } from 'react-router-dom';
import { useState } from 'react';
import { m as motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { cn } from '../../shared/lib/cn';
import { Button } from '../../shared/components/Button';
import { Badge } from '../../shared/components/Badge';
import { AIInsightCard } from '../../shared/components/AIInsightCard';
import { ResumeScoreCard } from '../../shared/components/ResumeScoreCard';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { fadeUp, fadeIn, staggerContainer } from '../../shared/lib/motion';
import { useResume, useRequestReview, useRequestAtsScore, useDeleteResume } from './hooks';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'analyzer', label: 'AI Review' },
  { key: 'ats', label: 'ATS Score' },
];

// Three related AI outputs (overview, AI review, ATS score) live as tabs on
// one page instead of three separate routes — a seeker comparing "what the
// AI flagged" against "what's actually in the resume" shouldn't have to
// navigate away and lose context to do it.
// Delete is a two-step control (Delete, then Confirm or Cancel). The server refuses with
// 409 while a job application still uses the resume, and says so; that message is shown.
/**
 * @param {{ resumeId: string | undefined }} props
 */
export function DeleteResumeControl(/** @type {any} */ { resumeId }) {
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const deleteResume = useDeleteResume();

  async function confirm() {
    try {
      await deleteResume.mutateAsync(/** @type {any} */ (resumeId));
      navigate('/app/resumes');
    } catch (err) {
      setConfirming(false);
      toast.error(/** @type {any} */ (err).message || 'Could not delete the resume');
    }
  }

  if (!confirming) {
    return (
      <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
        Delete
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-2" role="group" aria-label="Confirm delete">
      <span className="text-sm text-slate-600">Delete this resume?</span>
      <Button variant="destructive" size="sm" loading={deleteResume.isPending} onClick={confirm}>
        Confirm delete
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </div>
  );
}

export function ResumeDetailPage() {
  const { resumeId } = useParams();
  const [tab, setTab] = useState('overview');
  const { data: resume, isLoading, isError, refetch } = useResume(resumeId);

  if (isLoading) return <Skeleton className="h-64 w-full max-w-3xl mx-auto" />;
  if (isError || !resume) return <ErrorState onRetry={refetch} />;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <motion.div
        variants={fadeUp}
        initial="hidden"
        animate="show"
        className="flex flex-wrap items-start justify-between gap-3"
      >
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{resume.title}</h1>
          <p className="text-sm text-slate-500 mt-1">
            Updated {new Date(resume.updatedAt).toLocaleDateString()}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button as={Link} to={`/app/resumes/${resumeId}/edit`} variant="secondary" size="sm">
            Edit
          </Button>
          <DeleteResumeControl resumeId={resumeId} />
        </div>
      </motion.div>

      <div className="flex gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              'px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
              tab === t.key
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <motion.div key={tab} variants={fadeIn} initial="hidden" animate="show">
        {tab === 'overview' && <OverviewTab resume={resume} />}
        {tab === 'analyzer' && <AnalyzerTab resumeId={resumeId} />}
        {tab === 'ats' && <AtsTab resumeId={resumeId} />}
      </motion.div>
    </div>
  );
}

/**
 * @param {{ resume: any }} props
 */
function OverviewTab(/** @type {any} */ { resume }) {
  const data = resume.structuredData || {};
  return (
    <div className="space-y-5">
      {data.summary && <p className="text-sm text-slate-700">{data.summary}</p>}

      {data.skills?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {data.skills.map((/** @type {any} */ s) => (
            <Badge key={s}>{s}</Badge>
          ))}
        </div>
      )}

      {data.experience?.length > 0 && (
        <div>
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Experience</h2>
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            animate="show"
            className="space-y-3"
          >
            {data.experience.map((/** @type {any} */ exp, /** @type {any} */ i) => (
              <motion.div
                key={i}
                variants={fadeUp}
                className="rounded-lg border border-slate-200 p-4 transition-colors hover:border-slate-300 hover:bg-slate-50/60"
              >
                <p className="text-sm font-medium text-slate-900">
                  {exp.title} · {exp.company}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {exp.startDate} — {exp.endDate || 'Present'}
                </p>
                {exp.description && (
                  <p className="text-sm text-slate-600 mt-1.5">{exp.description}</p>
                )}
              </motion.div>
            ))}
          </motion.div>
        </div>
      )}
    </div>
  );
}

/**
 * @param {{ resumeId: string | undefined }} props
 */
function AnalyzerTab(/** @type {any} */ { resumeId }) {
  const review = useRequestReview(resumeId);
  const suggestions = /** @type {any} */ (review.result)?.suggestions || [];

  return (
    <div className="space-y-4">
      {!review.result && (
        <Button onClick={() => review.trigger()} loading={review.isLoading}>
          Run AI review
        </Button>
      )}

      {suggestions.length > 0 && (
        <div className="space-y-3">
          {suggestions.map((/** @type {any} */ s, /** @type {any} */ i) => (
            <AIInsightCard key={i} title={s.section}>
              <p className="font-medium text-slate-800">{s.issue}</p>
              <p>{s.suggestion}</p>
            </AIInsightCard>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * @param {{ resumeId: string | undefined }} props
 */
function AtsTab(/** @type {any} */ { resumeId }) {
  const ats = useRequestAtsScore(resumeId);

  return (
    <div className="space-y-4">
      {!ats.result && (
        <Button onClick={() => ats.trigger(undefined)} loading={ats.isLoading}>
          Calculate ATS score
        </Button>
      )}

      {ats.result && (
        <>
          <ResumeScoreCard
            score={/** @type {any} */ (ats.result).score}
            breakdown={/** @type {any} */ (ats.result).breakdown}
          />
          {
            /** @type {any} */ (ats.result).missingKeywords?.length > 0 && (
              <AIInsightCard title="Missing keywords">
                <div className="flex flex-wrap gap-1.5">
                  {
                    /** @type {any} */ (ats.result).missingKeywords.map((/** @type {any} */ kw) => (
                      <Badge key={kw} variant="warning">
                        {kw}
                      </Badge>
                    ))
                  }
                </div>
              </AIInsightCard>
            )
          }
        </>
      )}
    </div>
  );
}
