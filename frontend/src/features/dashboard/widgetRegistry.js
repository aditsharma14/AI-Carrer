import { AtsScoreWidget } from '../ats-scoring/AtsScoreWidget';
import { SkillGapWidget } from '../coaching/SkillGapWidget';
import { LearningRecsWidget } from '../learning/LearningRecsWidget';
import { InterviewerNotice } from './InterviewerNotice';
import { RecruiterOverviewWidget } from '../analytics/RecruiterOverviewWidget';

// Data, not JSX — Dashboard.jsx just maps over whichever list matches the
// active role. Each widget fetches its own data independently (see
// docs/ARCHITECTURE.md §2.3), so adding/reordering a widget here never
// touches a shared "dashboard data" object.
export const WIDGETS_BY_ROLE = {
  seeker: [AtsScoreWidget, SkillGapWidget, LearningRecsWidget],
  recruiter: [RecruiterOverviewWidget],
};
/** @type {any} */ (WIDGETS_BY_ROLE).hiring_manager = WIDGETS_BY_ROLE.recruiter;
/** @type {any} */ (WIDGETS_BY_ROLE).org_admin = WIDGETS_BY_ROLE.recruiter;
// An interviewer has one honest page, not the recruiter's overview (whose numbers the role may not read): see InterviewerNotice.
/** @type {any} */ (WIDGETS_BY_ROLE).interviewer = [InterviewerNotice];
