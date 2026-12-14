import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.js',
    // `npm run test:coverage`. The gate sits just below the numbers measured on 2026-12-14 after the shared-component tests (statements 59.92, branches 59.59, functions 44.77, lines 63.68; before them 57.71 / 54.74 / 42.45 / 61.51; the screen tests had measured statements 56.34, branches
    // 54.08, functions 41.19, lines 60.12; they were 32.97 / 30.92 / 23.91 / 34.91 on 2026-12-07). It fails the run if coverage falls; raise it when
    // the numbers rise, never lower it.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/**/*.test.{js,jsx}', 'src/test/**'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: { statements: 58, branches: 58, functions: 43, lines: 62 },
    },
  },
})
