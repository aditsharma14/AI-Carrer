import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import {
  generate,
  OUT,
  SCALES,
  TEXT_STEPS,
  MIN_CONTRAST,
  LIGHTEST_SURFACE,
  contrast,
} from '../../../scripts/gen-dark-tokens.mjs';

describe('dark theme tokens (generated from the Tailwind palette)', () => {
  it('the committed dark.generated.css is exactly what the generator produces', () => {
    expect(fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n')).toBe(generate());
  });

  it('mirrors the non-text steps of every scale: step 50 takes the value of step 950 (steps 400 to 600 are text steps, lifted for contrast below)', () => {
    const css = generate();
    const theme = fs.readFileSync('node_modules/tailwindcss/theme.css', 'utf8');
    const light = (/** @type {string} */ name) =>
      /** @type {RegExpMatchArray} */ (
        theme.match(new RegExp(`--color-${name}:\\s*([^;]+);`))
      )[1].trim();
    for (const scale of SCALES) {
      expect(css).toContain(`--color-${scale}-50: ${light(`${scale}-950`)};`);
      expect(css).toContain(`--color-${scale}-950: ${light(`${scale}-50`)};`);
    }
    expect(css).toContain(`--color-white: ${light('slate-900')};`);
    expect(css).toContain(`--color-canvas: ${light('slate-950')};`);
    expect(css).toContain(`--color-surface: ${light('slate-900')};`);
  });

  it('lifts the text steps (400, 500, 600) of every scale to at least 4.5:1 on the lightest dark surface', () => {
    const css = generate();
    const theme = fs.readFileSync('node_modules/tailwindcss/theme.css', 'utf8');
    const value = (/** @type {string} */ name) =>
      /** @type {RegExpMatchArray} */ (
        theme.match(new RegExp(`--color-${name}:\\s*([^;]+);`))
      )[1].trim();
    for (const scale of SCALES) {
      for (const step of TEXT_STEPS) {
        const dark = /** @type {RegExpMatchArray} */ (
          css.match(new RegExp(`--color-${scale}-${step}: ([^;]+);`))
        )[1];
        expect(contrast(dark, value(LIGHTEST_SURFACE)), `${scale}-${step}`).toBeGreaterThanOrEqual(
          MIN_CONTRAST
        );
      }
    }
  });

  it('measures contrast the way WCAG does (black on white is 21:1)', () => {
    expect(contrast('oklch(0% 0 0)', 'oklch(100% 0 0)')).toBeCloseTo(21, 0);
  });

  it('only applies when the page is in dark mode', () => {
    expect(generate()).toMatch(/^html\[data-theme='dark'\] \{/m);
  });
});
