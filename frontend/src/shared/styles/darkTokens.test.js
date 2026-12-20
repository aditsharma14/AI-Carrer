import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { generate, OUT, SCALES } from '../../../scripts/gen-dark-tokens.mjs';

describe('dark theme tokens (generated from the Tailwind palette)', () => {
  it('the committed dark.generated.css is exactly what the generator produces', () => {
    expect(fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n')).toBe(generate());
  });

  it('mirrors every scale: step 50 takes the value of step 950 and the middle step stays', () => {
    const css = generate();
    const theme = fs.readFileSync('node_modules/tailwindcss/theme.css', 'utf8');
    const light = (/** @type {string} */ name) =>
      /** @type {RegExpMatchArray} */ (
        theme.match(new RegExp(`--color-${name}:\\s*([^;]+);`))
      )[1].trim();
    for (const scale of SCALES) {
      expect(css).toContain(`--color-${scale}-50: ${light(`${scale}-950`)};`);
      expect(css).toContain(`--color-${scale}-950: ${light(`${scale}-50`)};`);
      expect(css).toContain(`--color-${scale}-500: ${light(`${scale}-500`)};`);
    }
    expect(css).toContain(`--color-white: ${light('slate-900')};`);
    expect(css).toContain(`--color-canvas: ${light('slate-950')};`);
    expect(css).toContain(`--color-surface: ${light('slate-900')};`);
  });

  it('only applies when the page is in dark mode', () => {
    expect(generate()).toMatch(/^html\[data-theme='dark'\] \{/m);
  });
});
