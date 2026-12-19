import { LegalLayout, LegalSection } from './components/LegalLayout';

export function TermsPage() {
  return (
    <LegalLayout title="Terms of use" updated="20 December 2026">
      <p>
        These are the plain-language terms for using CareerCoach AI. By creating an account or using
        the public demo you agree to them.
      </p>

      <LegalSection title="What the service is">
        <p>
          Software that helps job seekers improve a resume and helps recruiters organise
          applications. Scores, rankings, skill gaps and coaching are produced by software and can
          be wrong. They are not a hiring decision: a person must make every hiring decision, and
          you are responsible for the decisions you make with the help of the tool.
        </p>
      </LegalSection>

      <LegalSection title="Your content">
        <p>
          You keep your content. You give the service permission to process it in order to provide
          the features you use. Only upload resumes and postings you have the right to use, and do
          not upload other people's personal data without their permission.
        </p>
      </LegalSection>

      <LegalSection title="Acceptable use">
        <p>
          No attempts to break, probe or overload the service, to reach another organization's data,
          or to hide instructions for the AI inside a resume. Accounts that do may be removed.
        </p>
      </LegalSection>

      <LegalSection title="The public demo">
        <p>
          The demo runs on sample data and made-up accounts, is reset every night and may be changed
          or switched off at any time. Do not enter real personal data into it.
        </p>
      </LegalSection>

      <LegalSection title="No warranty">
        <p>
          The service is provided as is, without warranties of any kind, and the operator is not
          liable for losses that come from using it, to the extent the law allows. This page is a
          starting point, not legal advice; the operator of a deployment should have it reviewed for
          their country.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}
