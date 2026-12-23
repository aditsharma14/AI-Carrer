import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PrivacyPage } from './PrivacyPage';
import { TermsPage } from './TermsPage';
import { PublicFooter } from './components/PublicFooter';

const renderPage = (/** @type {any} */ ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('privacy page', () => {
  it('says what is collected, where it goes, how long it is kept and how to leave', () => {
    renderPage(<PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1, name: /privacy/i })).toBeInTheDocument();
    for (const heading of [
      /what we collect/i,
      /what happens to a resume/i,
      /ai providers/i,
      /how long we keep/i,
      /your rights/i,
      /cookies and analytics/i,
      /contact/i,
    ]) {
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    }
  });
  it('states the facts the product actually implements', () => {
    renderPage(<PrivacyPage />);
    const text = document.body.textContent;
    expect(text).toMatch(/uploaded file is deleted/i);
    expect(text).toMatch(/export/i);
    expect(text).toMatch(/delete your account/i);
    expect(text).toMatch(/one cookie/i);
    expect(text).toMatch(/no advertising/i);
    expect(text).toMatch(/demo/i);
  });
  it('says what parsing sends: the whole text, with the name and dates NOT masked, and that masking can miss', () => {
    renderPage(<PrivacyPage />);
    const section = screen.getByRole('heading', { name: /ai providers/i }).parentElement;
    const text = /** @type {any} */ (section).textContent;
    expect(text).toMatch(/parsing a resume sends the whole text/i);
    expect(text).toMatch(/phone numbers\s+and street addresses are replaced/i);
    expect(text).toMatch(/name and your dates are not/i);
    expect(text).toMatch(/misses some formats/i);
    expect(text).not.toMatch(/scoring and coaching send the masked text/i);
  });
  it('gives the measured misses of the masking, not just that it can miss (audit round 2)', () => {
    renderPage(<PrivacyPage />);
    const section = screen.getByRole('heading', { name: /ai providers/i }).parentElement;
    const text = /** @type {any} */ (section).textContent;
    expect(text).toMatch(/0 of 37 phone numbers/i);
    expect(text).toMatch(/4 of 19 street addresses/i);
    expect(text).toMatch(/0 of 34/i);
    expect(text).toMatch(/20 of 40 achievement lines[\s\S]{0,200}?0 of 40/i);
    expect(text).toMatch(/small set/i);
    // what leaves with a name: the review reads the text as written, and a recruiter's match run also asks for summaries
    expect(text).toMatch(/review sends[^.]*a name written in your summary/i);
    expect(text).toMatch(/candidate's name, and so does a match run/i);
  });
  it('does not invent a contact address: with none configured it points to the repository', () => {
    renderPage(<PrivacyPage />);
    const contact = screen.getByRole('heading', { name: /contact/i }).parentElement;
    expect(within(/** @type {any} */ (contact)).queryByRole('link', { name: /@/ })).toBeNull();
    expect(/** @type {any} */ (contact).textContent).toMatch(/repository/i);
  });
});

describe('terms page', () => {
  it('is plain about what the service is and is not', () => {
    renderPage(<TermsPage />);
    expect(screen.getByRole('heading', { level: 1, name: /terms/i })).toBeInTheDocument();
    const text = document.body.textContent;
    expect(text).toMatch(/not (a )?(hiring|employment) decision/i);
    expect(text).toMatch(/as is/i);
    expect(text).toMatch(/synthetic|sample data/i);
  });
});

describe('footer', () => {
  it('links to both pages', () => {
    renderPage(<PublicFooter />);
    expect(screen.getByRole('link', { name: /privacy/i })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: /terms/i })).toHaveAttribute('href', '/terms');
  });
});
