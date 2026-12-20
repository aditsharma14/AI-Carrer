import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { m } from 'framer-motion';
import { MotionProvider } from './MotionProvider';

// People who set "reduce motion" in their operating system get no sliding or scaling; the page still fades. (WCAG 2.3.3)
/** @param {boolean} reduce */
function mockPrefersReducedMotion(reduce) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((/** @type {string} */ query) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }))
  );
}

afterEach(() => vi.unstubAllGlobals());

const Box = () => (
  <m.div data-testid="box" initial={{ x: -200 }} animate={{ x: 0 }} transition={{ duration: 5 }}>
    hello
  </m.div>
);

describe('reduced motion', () => {
  it('with "reduce motion" on, a sliding element is at its final place at once (the animation lasts 5 seconds)', async () => {
    mockPrefersReducedMotion(true);
    render(
      <MotionProvider>
        <Box />
      </MotionProvider>
    );
    await waitFor(
      () => expect(screen.getByTestId('box').style.transform || 'none').not.toContain('-200'),
      { timeout: 1000 }
    );
  });

  it('with "reduce motion" off, it starts where the animation starts', () => {
    mockPrefersReducedMotion(false);
    render(
      <MotionProvider>
        <Box />
      </MotionProvider>
    );
    expect(screen.getByTestId('box').style.transform).toContain('-200');
  });
});
