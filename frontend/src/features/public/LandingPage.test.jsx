import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingPage } from './LandingPage';

// jsdom has no IntersectionObserver, which framer-motion's scroll animations need.
beforeAll(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterAll(() => vi.unstubAllGlobals());

// PROD-04: the landing page once showed three invented endorsements attributed to
// named people. The product has no real users, so none may appear until there are
// real, consented ones. These tests fail if any invented testimonial comes back.
describe('LandingPage has no fabricated testimonials (PROD-04)', () => {
  function renderPage() {
    return render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>
    );
  }

  it('does not contain the removed testimonial text, names or roles', () => {
    const { container } = renderPage();
    const text = container.textContent;
    for (const removed of [
      'Priya Nair',
      'Daniel Osei',
      'Maria Gomez',
      'Head of Talent',
      'Recent CS Graduate',
      'caught three formatting issues',
      'cut resume screening time by more than half',
      'made me feel prepared instead of anxious',
      'Loved by both sides of the table',
    ]) {
      expect(text).not.toContain(removed);
    }
  });

  it('has no testimonial section, quote element or quotation-style attributed text', () => {
    const { container } = renderPage();
    expect(container.textContent).not.toMatch(/testimonial/i);
    expect(container.querySelectorAll('blockquote, q, figure > figcaption')).toHaveLength(0);
    // A quoted sentence followed by a person's name is how the removed cards read.
    expect(container.textContent).not.toMatch(
      /[“"][^”"]{40,}[”"]\s*[—-]?\s*[A-Z][a-z]+ [A-Z][a-z]+/
    );
  });
});
