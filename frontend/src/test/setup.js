import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { server } from './msw';
import { violations, contractState } from './contract';

// Whole-page tests wait for lazy routes and several fake requests; under coverage on a busy machine the default 1 s is too tight.
configure({ asyncUtilTimeout: 4000 });

// jsdom has no matchMedia, which the theme code and the reduced-motion check call. A person with no preference is the default; a test that
// needs another answer replaces it with vi.stubGlobal('matchMedia', ...).
if (!window.matchMedia) {
  window.matchMedia = (/** @type {string} */ query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  });
}

// jsdom has no IntersectionObserver, which the scroll-triggered animations and the count-up numbers use. Nothing is ever "in view" here.
if (!window.IntersectionObserver) {
  window.IntersectionObserver = /** @type {any} */ (
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
  );
}

// jsdom has no layout, so it has no scrollIntoView; the chat pages call it after every message.
Element.prototype.scrollIntoView = function scrollIntoView() {};

// Every request a test sends is checked against the API's real validators (see contract.js). A test that sends something the API would
// reject fails here, even when its fake API would have said yes. A test that sends such a request on purpose (to see how the page copes
// with the refusal) says so with allowContractViolations() in that test.
/** @type {Promise<string[]>[]} */
let pending = [];
server.events.on('request:start', ({ request }) => {
  const copy = request.clone();
  pending.push(
    copy
      .text()
      .catch(() => '')
      .then((text) => violations(copy.method, copy.url, text || null))
  );
});
beforeEach(() => {
  pending = [];
  contractState.allowed = false;
});
afterEach(async () => {
  const found = (await Promise.all(pending)).flat();
  pending = [];
  if (found.length && !contractState.allowed)
    throw new Error(
      'The page sent a request the real API would reject:\n  ' + [...new Set(found)].join('\n  ')
    );
});
