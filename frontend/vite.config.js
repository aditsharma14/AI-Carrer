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
    // `npm run test:coverage`. The gate sits just below the numbers measured on 2026-12-07 (statements 32.58, branches 30.92,
    // functions 23.61, lines 34.47, after the axiosClient tests). It fails the run if coverage falls; raise it when the numbers rise, never lower it.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/**/*.test.{js,jsx}', 'src/test/**'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: { statements: 32, branches: 30, functions: 23, lines: 34 },
    },
  },
})
