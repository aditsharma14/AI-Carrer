import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { RootLayout } from './RootLayout';
import { RequireAuth } from './guards/RequireAuth';
import { RequireOrgContext } from './guards/RequireOrgContext';
import { RequireRole } from './guards/RequireRole';
import { PageLoader } from '../shared/components/PageLoader';

// The signed-in shell (navbar, sidebar, menus, feedback dialog) is a chunk of its own too, so the public pages and the login screen do
// not download it. Every page is its own chunk instead of one ~1MB bundle — a seeker only
// ever downloads seeker pages, a recruiter only recruiter pages, and nobody
// downloads all ~30 pages just to see the login screen. Layouts/guards stay
// eager (tiny, needed immediately); only route content is lazy.
// The small pages of each side of the product share one lazy file (pages/hiring.js, pages/seeker.js): as separate files each paid for its
// own gzip header and dictionary (measured: 112 small files, 101 kB gzip apart, 66 kB together). Charts and the coach stay in their own files.
const DashboardLayout = lazy(() =>
  import('./DashboardLayout').then((m) => ({ default: m.DashboardLayout }))
);
const LandingPage = lazy(() =>
  import('../features/public/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const FeaturesPage = lazy(() =>
  import('../features/public/FeaturesPage').then((m) => ({ default: m.FeaturesPage }))
);
const PricingPage = lazy(() =>
  import('../features/public/PricingPage').then((m) => ({ default: m.PricingPage }))
);
const AboutPage = lazy(() =>
  import('../features/public/AboutPage').then((m) => ({ default: m.AboutPage }))
);
const PrivacyPage = lazy(() =>
  import('../features/public/PrivacyPage').then((m) => ({ default: m.PrivacyPage }))
);
const TermsPage = lazy(() =>
  import('../features/public/TermsPage').then((m) => ({ default: m.TermsPage }))
);
const LoginPage = lazy(() =>
  import('../features/auth/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const SignupPage = lazy(() =>
  import('../features/auth/SignupPage').then((m) => ({ default: m.SignupPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('../features/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const ResetPasswordPage = lazy(() =>
  import('../features/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const VerifyEmailPage = lazy(() =>
  import('../features/auth/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage }))
);
const AccountSettingsPage = lazy(() =>
  import('../features/account/AccountSettingsPage').then((m) => ({
    default: m.AccountSettingsPage,
  }))
);

const Dashboard = lazy(() =>
  import('../features/dashboard/Dashboard').then((m) => ({ default: m.Dashboard }))
);

const ResumeListPage = lazy(() =>
  import('./pages/seeker').then((m) => ({ default: m.ResumeListPage }))
);
const ResumeBuilderPage = lazy(() =>
  import('./pages/seeker').then((m) => ({ default: m.ResumeBuilderPage }))
);
const CoachingChatPage = lazy(() =>
  import('../features/coaching/CoachingChatPage').then((m) => ({ default: m.CoachingChatPage }))
);
const ResumeDetailPage = lazy(() =>
  import('./pages/seeker').then((m) => ({ default: m.ResumeDetailPage }))
);
const JobListPage = lazy(() => import('./pages/seeker').then((m) => ({ default: m.JobListPage })));
const JobDetailPage = lazy(() =>
  import('./pages/seeker').then((m) => ({ default: m.JobDetailPage }))
);
const SkillGapPage = lazy(() =>
  import('./pages/seeker').then((m) => ({ default: m.SkillGapPage }))
);
const CareerRoadmapPage = lazy(() =>
  import('./pages/seeker').then((m) => ({
    default: m.CareerRoadmapPage,
  }))
);
const LearningRecommendationsPage = lazy(() =>
  import('./pages/seeker').then((m) => ({
    default: m.LearningRecommendationsPage,
  }))
);
const MockInterviewPage = lazy(() =>
  import('./pages/seeker').then((m) => ({ default: m.MockInterviewPage }))
);
const MockInterviewSessionPage = lazy(() =>
  import('./pages/seeker').then((m) => ({
    default: m.MockInterviewSessionPage,
  }))
);
const InterviewFeedbackPage = lazy(() =>
  import('./pages/seeker').then((m) => ({
    default: m.InterviewFeedbackPage,
  }))
);
const ProfileSettingsPage = lazy(() =>
  import('./pages/seeker').then((m) => ({
    default: m.ProfileSettingsPage,
  }))
);

const JobsListPage = lazy(() =>
  import('./pages/hiring').then((m) => ({ default: m.JobsListPage }))
);
const JobFormPage = lazy(() => import('./pages/hiring').then((m) => ({ default: m.JobFormPage })));
const JobPostingDetailPage = lazy(() =>
  import('./pages/hiring').then((m) => ({ default: m.JobPostingDetailPage }))
);
const CandidateRankingPage = lazy(() =>
  import('./pages/hiring').then((m) => ({
    default: m.CandidateRankingPage,
  }))
);
const CandidateComparisonPage = lazy(() =>
  import('./pages/hiring').then((m) => ({
    default: m.CandidateComparisonPage,
  }))
);
const CandidateDetailsPage = lazy(() =>
  import('./pages/hiring').then((m) => ({
    default: m.CandidateDetailsPage,
  }))
);
const AiScreeningPage = lazy(() =>
  import('./pages/hiring').then((m) => ({ default: m.AiScreeningPage }))
);
const InterviewGeneratorPage = lazy(() =>
  import('./pages/hiring').then((m) => ({
    default: m.InterviewGeneratorPage,
  }))
);
const HiringAnalyticsPage = lazy(() =>
  import('../features/analytics/HiringAnalyticsPage').then((m) => ({
    default: m.HiringAnalyticsPage,
  }))
);
const TeamManagementPage = lazy(() =>
  import('./pages/hiring').then((m) => ({ default: m.TeamManagementPage }))
);
const MyApplicationsPage = lazy(() =>
  import('./pages/seeker').then((m) => ({
    default: m.MyApplicationsPage,
  }))
);
const AuditLogPage = lazy(() =>
  import('./pages/hiring').then((m) => ({ default: m.AuditLogPage }))
);
const CandidateSearchPage = lazy(() =>
  import('./pages/hiring').then((m) => ({
    default: m.CandidateSearchPage,
  }))
);
const FeedbackListPage = lazy(() =>
  import('./pages/hiring').then((m) => ({ default: m.FeedbackListPage }))
);
const InvitationsPage = lazy(() =>
  import('./pages/seeker').then((m) => ({ default: m.InvitationsPage }))
);
const OrgSettingsPage = lazy(() =>
  import('./pages/hiring').then((m) => ({ default: m.OrgSettingsPage }))
);

// The interviewer role is not here: every one of these pages is a 403 for it (P2-04).
// Only these roles have a résumé (the API answers 403 to the others): a recruiter who types the address lands on the dashboard.
const RESUME_ROLES = ['seeker', 'org_admin'];
const RECRUITER_ROLES = ['recruiter', 'hiring_manager', 'org_admin'];

export function AppRouter() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route element={<RootLayout />}>
          {/* Public */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/confirm-email-change" element={<VerifyEmailPage kind="change" />} />

          {/* Authenticated app */}
          <Route element={<RequireAuth />}>
            <Route element={<RequireOrgContext />}>
              <Route path="/app" element={<DashboardLayout />}>
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route path="dashboard" element={<Dashboard />} />

                {/* Job seeker */}
                <Route element={<RequireRole roles={RESUME_ROLES} />}>
                  <Route path="resumes" element={<ResumeListPage />} />
                  <Route path="resumes/new" element={<ResumeBuilderPage />} />
                  <Route path="resumes/:resumeId" element={<ResumeDetailPage />} />
                  <Route path="resumes/:resumeId/edit" element={<ResumeBuilderPage />} />
                </Route>
                <Route path="coach" element={<CoachingChatPage />} />
                <Route path="job-matching" element={<JobListPage />} />
                <Route path="job-matching/:jobId" element={<JobDetailPage />} />
                <Route path="skill-gap" element={<SkillGapPage />} />
                <Route path="career-roadmap" element={<CareerRoadmapPage />} />
                <Route path="learning" element={<LearningRecommendationsPage />} />
                <Route path="interview/mock" element={<MockInterviewPage />} />
                <Route path="interview/mock/:sessionId" element={<MockInterviewSessionPage />} />
                <Route path="interview/feedback/:sessionId" element={<InterviewFeedbackPage />} />
                <Route path="applications" element={<MyApplicationsPage />} />
                <Route path="invitations" element={<InvitationsPage />} />
                <Route path="settings/profile" element={<ProfileSettingsPage />} />
                <Route path="settings/account" element={<AccountSettingsPage />} />

                {/* Recruiter / hiring side */}
                <Route element={<RequireRole roles={RECRUITER_ROLES} />}>
                  <Route path="jobs" element={<JobsListPage />} />
                  <Route path="jobs/new" element={<JobFormPage />} />
                  <Route path="jobs/:jobId" element={<JobPostingDetailPage />} />
                  <Route path="jobs/:jobId/edit" element={<JobFormPage />} />
                  <Route path="candidates" element={<CandidateRankingPage />} />
                  <Route path="candidate-search" element={<CandidateSearchPage />} />
                  <Route path="candidates/compare" element={<CandidateComparisonPage />} />
                  <Route path="candidates/:candidateId" element={<CandidateDetailsPage />} />
                  <Route path="screening" element={<AiScreeningPage />} />
                  <Route path="interview-generator" element={<InterviewGeneratorPage />} />
                  <Route path="analytics" element={<HiringAnalyticsPage />} />
                  <Route path="team" element={<TeamManagementPage />} />
                  <Route path="settings/organization" element={<OrgSettingsPage />} />
                </Route>
                <Route element={<RequireRole roles={['org_admin']} />}>
                  <Route path="audit-log" element={<AuditLogPage />} />
                  <Route path="feedback" element={<FeedbackListPage />} />
                </Route>
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
