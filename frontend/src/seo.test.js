import { describe, it, expect } from 'vitest';
import fs from 'node:fs';

// Found by Lighthouse (5h): the page had no meta description, /robots.txt answered with the app's index.html, and the fonts came from a
// render-blocking third-party stylesheet.
describe('search and loading basics', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const css = fs.readFileSync('src/index.css', 'utf8');

  it('index.html has a meta description of a useful length', () => {
    const m = html.match(/<meta\s+name="description"\s+content="([^"]+)"/);
    expect(m).not.toBeNull();
    const text = /** @type {RegExpMatchArray} */ (m)[1];
    expect(text.length).toBeGreaterThan(50);
    expect(text.length).toBeLessThanOrEqual(160);
  });

  it('robots.txt is a real robots file that points crawlers away from the signed-in app', () => {
    const robots = fs.readFileSync('public/robots.txt', 'utf8');
    expect(robots).toMatch(/^User-agent: \*/m);
    expect(robots).toMatch(/^Disallow: \/app\//m);
    expect(robots).not.toMatch(/<html/i);
  });

  it('fonts are self-hosted: no third-party font stylesheet or host', () => {
    expect(css).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(css).toContain('@fontsource-variable/inter');
  });
});
