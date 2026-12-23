import { LegalLayout, LegalSection } from './components/LegalLayout';

// Operators set VITE_CONTACT_EMAIL when they deploy. With none set, the page does not invent an address.
const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL || '';

export function PrivacyPage() {
  return (
    <LegalLayout title="Privacy" updated="22 December 2026">
      <p>
        CareerCoach AI scores resumes, finds skill gaps and ranks candidates. This page says what it
        stores, who sees it and how to take it back. It describes what the software does; the
        operator of a deployment is responsible for that deployment.
      </p>

      <LegalSection title="What we collect">
        <p>
          Your name, email address and a salted hash of your password; the resumes, job postings,
          applications, coaching conversations and mock-interview answers you create; the device
          label of each place you are signed in; the notes you send through the feedback box; and an
          audit trail of actions taken in your organization.
        </p>
      </LegalSection>

      <LegalSection title="What happens to a resume">
        <p>
          An uploaded file is deleted as soon as it has been parsed, and at the latest after 24
          hours. The text and the structured data stay in your account until you delete them.
        </p>
      </LegalSection>

      <LegalSection title="AI providers and what they receive">
        <p>
          Parsing a resume sends the whole text of it to the AI provider the deployment is
          configured to use (a free-tier hosted model service, or a model running on the
          operator&apos;s own machine). Before that, email addresses, profile links, phone numbers
          and street addresses are replaced by placeholders. Your name and your dates are not,
          because the model needs the whole text to read your experience and education. The masking
          is a best-effort pattern match and misses some formats, so anything it misses is sent. On
          a small set of 62 texts that we wrote and froze before writing the newest phone and
          address rules, it left 0 of 37 phone numbers and 4 of 19 street addresses unmasked (16 of
          37 and 12 of 19 before those rules), and changed 0 of 34 strings it should have left
          alone. On 40 more resume lines with numbers in them, the previous rules changed 20 of 40
          achievement lines wrongly (a count before a word such as Drive or Lane read as an
          address); the current rules change 0 of 40. That set is small and was written by the
          people who wrote the rules, so it is not a rate for real resumes. An independent probe
          still found street addresses written in Chinese, Japanese, Russian and Polish, and phone
          numbers written out in words, getting through.
        </p>
        <p>
          Reviewing a resume sends its parsed fields, with the same contact details replaced; the
          review sends a name written in your summary as it is. Matching and search send text with
          your name, contact details and graduation years replaced. Score explanations, interview
          questions and skill-gap explanations send skills, roles and scores, not your resume. A
          recruiter&apos;s candidate summary sends the candidate&apos;s name, and so does a match
          run, which asks for those summaries. What you type to the coach or in a mock interview is
          sent as you typed it. Text that reads like instructions to an AI is removed from a resume
          before a model sees it, but that check is easy to get around and is not a safeguard for
          your data.
        </p>
        <p>
          Nothing is used to train a model by us. The provider&apos;s own terms apply to what it
          receives. The full list is in the project&apos;s PRIVACY_FLOWS document.
        </p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <p>
          Until you delete it. Deleting your account removes your resumes, their versions and
          vectors, your applications, your sessions and everything else listed under Account
          settings, and removes any organization you were the only member of. The audit trail stays,
          with your identity replaced by a random pseudonym and its free text removed.
        </p>
      </LegalSection>

      <LegalSection title="Your rights">
        <p>
          In Settings, Account, you can export everything we hold about you as a file, and delete
          your account. Both ask for your password again. If you cannot sign in, contact the
          operator (below).
        </p>
      </LegalSection>

      <LegalSection title="Cookies and analytics">
        <p>
          One cookie: a secure, HTTP-only cookie that keeps you signed in. No advertising, no
          tracking pixels, no third-party cookies. Analytics are off unless the operator turns them
          on, and when on they respect your browser's Do Not Track setting.
        </p>
        <p>
          The public demo uses made-up accounts and sample data, is reset every night, and anything
          typed into it, including feedback, may be read by the operator and is erased at the next
          reset.
        </p>
      </LegalSection>

      <LegalSection title="Contact">
        {CONTACT_EMAIL ? (
          <p>
            Write to{' '}
            <a className="text-indigo-600 underline" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>
            .
          </p>
        ) : (
          <p>
            This deployment has not published a contact address yet. Until it does, open an issue in
            the project repository.
          </p>
        )}
      </LegalSection>
    </LegalLayout>
  );
}
