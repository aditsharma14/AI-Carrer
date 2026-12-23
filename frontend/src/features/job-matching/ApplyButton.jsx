import { Link } from 'react-router-dom';
import { CheckCircle2, Info } from 'lucide-react';
import { Button } from '../../shared/components/Button';
import { useResumes } from '../resumes/hooks';
import { useApplyToJob } from './hooks';

// One control, four states:
//   - ready:           "Apply" button
//   - applied:         the application was sent (201)
//   - already applied: the server answered 409
//   - no resume:       the seeker has none (known up front from the resume list, or the
//                      server answered 400 "Upload a resume before applying"), with a link
//                      to add one
// Which resume is sent is decided by the server (the seeker's newest).
/**
 * @param {{ jobId: string | undefined }} props
 */
export function ApplyButton(/** @type {any} */ { jobId }) {
  const apply = useApplyToJob(jobId);
  const { items: resumes, isLoading } = useResumes();
  const status = /** @type {any} */ (apply.error)?.status;

  if (apply.isSuccess) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
      >
        <CheckCircle2 size={15} /> Application sent. The recruiter can now see your resume.
      </div>
    );
  }

  if (status === 409) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
      >
        <CheckCircle2 size={15} className="text-slate-400" /> You have already applied to this job.{' '}
        <Link to="/app/applications" className="underline">
          See My applications
        </Link>
        .
      </div>
    );
  }

  const noResume =
    (status === 400 && /resume/i.test(/** @type {any} */ (apply.error).message || '')) ||
    (!isLoading && resumes.length === 0);
  if (noResume) {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
      >
        <Info size={15} /> Add a resume before you apply.
        <Button as={Link} to="/app/resumes" size="sm" variant="secondary">
          Add a resume
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Button onClick={() => apply.mutate()} loading={apply.isPending} disabled={isLoading}>
        Apply
      </Button>
      {apply.isError && (
        <p role="alert" className="text-sm text-rose-600">
          {apply.error.message || 'Could not send your application. Please try again.'}
        </p>
      )}
    </div>
  );
}
