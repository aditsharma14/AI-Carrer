import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

// Audit round 1, m4: mutation testing changed the preview switch and the roadmap connector and these tests still passed, because they only
// looked for removed text. These ones look at what each tab shows, inside the preview card (the hero shows an ATS card of its own).
describe('LandingPage product previews', () => {
  function renderPage() {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>
    );
    // the preview section only: the hero shows an ATS card and a caption of its own, and the card here is replaced when the tab changes
    const card = /** @type {HTMLElement} */ (
      screen.getByText('See it before you sign up').closest('section')
    );
    return within(card);
  }

  it('starts on the ATS analysis and shows only that preview', () => {
    const preview = renderPage();
    expect(preview.getByText('Keywords')).toBeInTheDocument();
    expect(preview.queryByText(/challenging project you led/i)).toBeNull();
    expect(preview.queryByText('Senior Backend Engineer')).toBeNull();
    expect(preview.queryByText('Kubernetes')).toBeNull();
  });

  it.each([
    ['AI Interview', /challenging project you led/i],
    ['Resume Builder', /Senior Backend Engineer/],
    ['Career Roadmap', /Kubernetes/],
  ])(
    'shows the %s preview, and not the ATS one, after its tab is clicked',
    async (tab, expected) => {
      const preview = renderPage();
      await userEvent.click(screen.getByRole('button', { name: new RegExp(tab, 'i') }));
      expect(await preview.findByText(expected)).toBeInTheDocument();
      await vi.waitFor(() => expect(preview.queryByText('Keywords')).toBeNull());
    }
  );

  it('draws a connector between roadmap steps but not after the last one', async () => {
    const preview = renderPage();
    await userEvent.click(screen.getByRole('button', { name: /career roadmap/i }));
    await preview.findByText('Kubernetes');
    const steps = ['System Design', 'Kubernetes', 'GraphQL'].map(
      (skill) => /** @type {HTMLElement} */ (preview.getByText(skill).closest('.flex.gap-4'))
    );
    expect(steps.every(Boolean)).toBe(true);
    expect(steps.map((step) => step.querySelectorAll('.w-px').length)).toEqual([1, 1, 0]);
  });
});
