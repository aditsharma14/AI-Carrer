import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingPage } from './LandingPage';
import { AboutPage } from './AboutPage';
import { PricingPage } from './PricingPage';

// The product has no customers yet, so the public pages may not claim any: no user counts, no company counts, no speed-up figures, no
// "trusted by". The numbers that remain are counts of things in the product itself, and the example scores in the pictures are labelled
// as sample data. (Same rule as PROD-04 for testimonials.)
beforeAll(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  // The count-up animation never runs in jsdom, so the final number is checked through the source of the counts instead.
});
afterAll(() => vi.unstubAllGlobals());

const INVENTED = [
  /trusted by/i,
  /10,?000/,
  /\b500\+/,
  /faster job search/i,
  /resumes scored/i,
  /companies hiring/i,
];

describe.each([
  ['landing', LandingPage],
  ['about', AboutPage],
])('%s page makes no claims about customers or results', (_name, Page) => {
  it('contains none of the invented figures', () => {
    const { container } = render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    );
    const text = container.textContent || '';
    for (const pattern of INVENTED) expect(text).not.toMatch(pattern);
  });
});

describe('the example scores in the landing page pictures', () => {
  it('are labelled as sample data', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>
    );
    expect(screen.getAllByText(/sample data/i).length).toBeGreaterThan(0);
  });
});

// There is no billing in the product (docs/STAFF_ENGINEERING_AUDIT.md puts it out of scope), so the plans are a packaging sketch and the
// pages must say so instead of promising payments, cancellation or monthly charges.
describe('pricing', () => {
  it('the pricing page says there is no billing yet', () => {
    render(
      <MemoryRouter>
        <PricingPage />
      </MemoryRouter>
    );
    expect(screen.getByText(/no billing yet/i)).toBeInTheDocument();
  });

  it('the landing page does not promise cancellation of a paid plan', () => {
    const { container } = render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>
    );
    expect(container.textContent).not.toMatch(/cancel/i);
    expect(screen.getAllByText(/no billing yet/i).length).toBeGreaterThan(0);
  });
});
