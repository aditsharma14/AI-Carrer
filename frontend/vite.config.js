import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'jsdom',
    // Tests call the API on the page's own origin, so the browser-like jsdom does no cross-origin (CORS) preflight that the fake API in
    // src/test/msw.js would have to answer. The real build keeps VITE_API_URL from its environment.
    env: { VITE_API_URL: '/api/v1' },
    globals: true,
    setupFiles: './src/test/setup.js',
    // `npm run test:coverage`. The gate sits just below the numbers measured on 2026-12-20 after the page-level tests that run the real app
    // against a fake API (src/test/*.integration.test.jsx): statements 93.81, branches 87.93, functions 91.67, lines 94.69 (before them 70.98 / 66.69 /
    // 55.18 / 74.05). It fails the run if coverage falls; raise it when the numbers rise, never lower it.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/**/*.test.{js,jsx}', 'src/test/**'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: { statements: 93, branches: 87, functions: 91, lines: 94 },
    },
  },
});
