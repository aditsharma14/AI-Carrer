// The public demo's fixed cast (DEMO_MODE). Everything here is synthetic: invented people, a made-up company, no real contact details.
// The addresses use the reserved .invalid top-level domain, so no mail can ever reach a real inbox. The password is NOT here: it comes from
// the DEMO_PASSWORD environment variable and is never written to a file, a log or a response.
const DEMO_ACCOUNTS = [
  {
    key: 'recruiter',
    label: 'Try as a recruiter',
    description: 'Open jobs, ranked candidates and a hiring pipeline for a made-up company.',
    role: 'org_admin',
    name: 'Dana Recruiter',
    email: 'recruiter@demo.invalid',
    organizationName: 'Northwind Demo Hiring',
  },
  {
    key: 'seeker',
    label: 'Try as a job seeker',
    description: 'A personal workspace: resumes, job matches, skill gaps and the career coach.',
    role: 'seeker',
    name: 'Sam Seeker',
    email: 'seeker@demo.invalid',
    organizationName: 'Sam Seeker (personal workspace)',
  },
];

// Jobs the recruiter demo starts with. Titles and skills match the evaluation taxonomy so matching has something to match.
const DEMO_JOBS = [
  { title: 'Backend Engineer (Node.js)', location: 'Remote', employmentType: 'full_time', description: 'Build and run the APIs behind a hiring platform. You will own services end to end: design, tests, deployment and on-call.', skills: ['Node.js', 'Express', 'MongoDB', 'Redis', 'Docker'], status: 'open' },
  { title: 'Frontend Engineer (React)', location: 'Pune, India', employmentType: 'full_time', description: 'Build accessible, fast React interfaces for recruiters and candidates, with a focus on forms, tables and state that stays correct.', skills: ['React', 'JavaScript', 'CSS', 'REST APIs'], status: 'open' },
  { title: 'Data Analyst', location: 'Bengaluru, India', employmentType: 'full_time', description: 'Turn hiring funnel data into decisions. SQL, dashboards and clear writing.', skills: ['SQL', 'Python', 'Excel', 'Data Visualization'], status: 'open' },
  { title: 'DevOps Engineer', location: 'Remote', employmentType: 'contract', description: 'Keep deployments boring: CI pipelines, container images, backups and alerts.', skills: ['Docker', 'AWS', 'CI/CD', 'Linux'], status: 'open' },
];

module.exports = { DEMO_ACCOUNTS, DEMO_JOBS };
