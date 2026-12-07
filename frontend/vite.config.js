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
    // `npm run test:coverage`. The gate sits just below the numbers measured on 2026-12-07 (statements 29.89, branches 29.33,
    // functions 21.94, lines 31.51). It fails the run if coverage falls; raise it when the numbers rise, never lower it.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/**/*.test.{js,jsx}', 'src/test/**'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: { statements: 29, branches: 29, functions: 21, lines: 31 },
    },
  },
})
