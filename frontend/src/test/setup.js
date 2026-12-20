import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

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
