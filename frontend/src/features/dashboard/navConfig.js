import {
  LayoutDashboard,
  FileText,
  Briefcase,
  Target,
  Map,
  GraduationCap,
  Mic,
  Settings,
  Users,
  Sparkles,
  BarChart3,
  UserCog,
  MessageSquare,
  Mail,
  ClipboardList,
  Search,
  ScrollText,
  MessageSquareText,
} from 'lucide-react';

// One nav list per role — Sidebar just renders whichever list matches
// useOrg().role. Keeping this as data (not JSX) means adding a nav item is a
// one-line change, not a markup change.
export const NAV_BY_ROLE = {
  seeker: [
    { to: '/app/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/app/resumes', label: 'Resumes', icon: FileText },
    { to: '/app/job-matching', label: 'Job Matching', icon: Briefcase },
    { to: '/app/applications', label: 'My applications', icon: ClipboardList },
    { to: '/app/skill-gap', label: 'Skill Gap', icon: Target },
    { to: '/app/coach', label: 'Career Coach', icon: MessageSquare },
    { to: '/app/career-roadmap', label: 'Career Roadmap', icon: Map },
    { to: '/app/learning', label: 'Learning', icon: GraduationCap },
    { to: '/app/interview/mock', label: 'Mock Interview', icon: Mic },
    { to: '/app/invitations', label: 'Invitations', icon: Mail },
    { to: '/app/settings/profile', label: 'Profile', icon: Settings },
    { to: '/app/settings/account', label: 'Account & data', icon: Settings },
  ],
  recruiter: [
    { to: '/app/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/app/jobs', label: 'Jobs', icon: Briefcase },
    { to: '/app/candidates', label: 'Candidates', icon: Users },
    { to: '/app/candidate-search', label: 'Candidate search', icon: Search },
    { to: '/app/screening', label: 'AI Screening', icon: Sparkles },
    { to: '/app/interview-generator', label: 'Interview Generator', icon: Mic },
    { to: '/app/analytics', label: 'Hiring Analytics', icon: BarChart3 },
    { to: '/app/team', label: 'Team', icon: UserCog },
    { to: '/app/invitations', label: 'Invitations', icon: Mail },
    { to: '/app/settings/organization', label: 'Org Settings', icon: Settings },
  ],
};
// An interviewer can open no hiring page (the API answers 403 to all of them), so their menu is the dashboard note and their own account.
/** @type {any} */ (NAV_BY_ROLE).interviewer = [
  { to: '/app/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/app/invitations', label: 'Invitations', icon: Mail },
  { to: '/app/settings/profile', label: 'Profile', icon: Settings },
  { to: '/app/settings/account', label: 'Account & data', icon: Settings },
];
// hiring_manager and org_admin reuse the recruiter nav — capability
// differences within those pages are enforced by RBAC, not by hiding nav items.
/** @type {any} */ (NAV_BY_ROLE).hiring_manager = NAV_BY_ROLE.recruiter;
// Only an administrator can read the audit log and the feedback notes, so only their menu has them (after Team).
const AFTER_TEAM = NAV_BY_ROLE.recruiter.findIndex((item) => item.to === '/app/team') + 1;
/** @type {any} */ (NAV_BY_ROLE).org_admin = [
  ...NAV_BY_ROLE.recruiter.slice(0, AFTER_TEAM),
  { to: '/app/audit-log', label: 'Audit log', icon: ScrollText },
  { to: '/app/feedback', label: 'Feedback', icon: MessageSquareText },
  ...NAV_BY_ROLE.recruiter.slice(AFTER_TEAM),
];
