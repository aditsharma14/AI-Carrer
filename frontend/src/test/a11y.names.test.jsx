import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import { server, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';
import { anything, WALK } from './walk';

// P2-17: every field on every page has a name a screen reader can say: a label, aria-label or aria-labelledby. A placeholder is not a
// name (it disappears when typing and is not read as one), which is how the Team invite address, the search boxes and the target-role
// fields went unnamed.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** The name a field has from a label or an aria attribute; '' when it has none. @param {Element} el */
function nameOf(el) {
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria;
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const text = by
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() || '')
      .join(' ')
      .trim();
    if (text) return text;
  }
  const labels = /** @type {any} */ (el).labels;
  return labels && labels.length
    ? [...labels]
        .map((l) => l.textContent?.trim())
        .join(' ')
        .trim()
    : '';
}

describe('every field has an accessible name', () => {
  for (const [role, routes] of WALK) {
    for (const route of routes) {
      it(`${role} on /app/${route}`, async () => {
        server.use(...signedIn(/** @type {any} */ (role)), ...anything());
        renderApp(`/app/${route}`);
        await screen.findByRole('main', {}, { timeout: 4000 }).catch(() => null);
        await new Promise((resolve) => setTimeout(resolve, 150));
        const unnamed = [...document.querySelectorAll('input, select, textarea')]
          .filter((el) => !['hidden', 'submit', 'button'].includes(/** @type {any} */ (el).type))
          .filter((el) => !el.closest('[aria-hidden="true"]'))
          .filter((el) => !nameOf(el))
          .map(
            (el) =>
              `<${el.tagName.toLowerCase()} ${el.getAttribute('name') || el.getAttribute('placeholder') || el.id || ''}>`
          );
        expect(unnamed).toEqual([]);
      });
    }
  }
});
