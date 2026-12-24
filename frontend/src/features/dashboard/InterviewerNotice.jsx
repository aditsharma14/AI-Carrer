import { Card, CardHeader } from '../../shared/components/Card';

// The one page an interviewer has (P2-04). Nothing in the app assigns an interviewer to a candidate or an interview yet, and the job and
// candidate pages are closed to the role, so there is nothing to open: say so, instead of a menu of pages that all answer "forbidden".
export function InterviewerNotice() {
  return (
    <Card className="md:col-span-2 lg:col-span-3">
      <CardHeader title="Interviews assigned to you" />
      <p className="text-sm text-slate-700">Nothing is assigned to you.</p>
      <p className="mt-2 text-sm text-slate-500">
        Your organization gave you the interviewer role. Assigning people to interviews is not part
        of this app yet, so there are no candidates, jobs or interview notes for you to open here.
        An administrator can move you to another role on the Team page if you need more access.
      </p>
    </Card>
  );
}
