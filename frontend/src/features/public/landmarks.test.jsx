import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingPage } from './LandingPage';
import { FeaturesPage } from './FeaturesPage';
import { PricingPage } from './PricingPage';
import { AboutPage } from './AboutPage';
import { PrivacyPage } from './PrivacyPage';
import { TermsPage } from './TermsPage';

// jsdom has no IntersectionObserver, which the scroll animations need.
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

// A screen-reader user jumps to the main landmark and to the one top-level heading. Every public page needs both, and the footer
// (contentinfo) and header (banner) must stay outside the main landmark. Found by the browser checks in e2e/browser.
const PAGES = [
  ['landing', LandingPage],
  ['features', FeaturesPage],
  ['pricing', PricingPage],
  ['about', AboutPage],
  ['privacy', PrivacyPage],
  ['terms', TermsPage],
];

describe.each(PAGES)('%s page', (_name, Page) => {
  it('has one main landmark and exactly one h1', () => {
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    );
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});

describe.each(PAGES)('%s page headings', (_name, Page) => {
  it('never skip a level going down (h1 to h3 with no h2 confuses screen-reader navigation; Lighthouse heading-order)', () => {
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    );
    const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
    levels.forEach((level, i) => {
      if (i > 0)
        expect(level, `heading ${i + 1} (h${level}) after h${levels[i - 1]}`).toBeLessThanOrEqual(
          levels[i - 1] + 1
        );
    });
  });
});
