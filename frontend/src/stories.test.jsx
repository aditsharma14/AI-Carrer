import { describe, it, expect } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';

// Every story in the workshop (npm run workshop) renders without error and has no accessibility violation axe can find in jsdom.
// jsdom has no layout, so color contrast is checked separately, in a real browser (Phase 5f).
const modules = /** @type {Record<string, Record<string, any>>} */ (
  import.meta.glob('./**/*.stories.{js,jsx}', { eager: true })
);
const cases = Object.entries(modules).flatMap(([file, mod]) =>
  Object.entries(mod)
    .filter(([, value]) => typeof value === 'function')
    .map(([name, Story]) => [`${file.replace('./', '')} › ${name}`, Story])
);

describe('workshop stories', () => {
  it('there are stories for the shared components', () => {
    expect(cases.length).toBeGreaterThanOrEqual(15);
  });

  it.each(cases)('%s renders and has no axe violation', async (_name, Story) => {
    const { container } = render(
      <MemoryRouter>
        <Story />
      </MemoryRouter>
    );
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    cleanup();
  });
});
