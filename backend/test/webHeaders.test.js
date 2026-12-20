import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// SEC-04. The web container's security headers, checked on the files that build the image.
// (The running container is checked too: the "Security headers on the web container" step in
// .github/workflows/ci.yml curls it. This test is the fast, local half.)
const web = path.resolve(__dirname, '../../frontend');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const nginx = read('nginx.conf');
const snippet = read('security-headers.conf');
const dockerfile = read('Dockerfile');

// What the Dockerfile does with the snippet, so the CSP can be inspected as served.
const render = (apiUrl) => {
  const origin = apiUrl.replace(/^(https?:\/\/[^/]+).*$/, '$1');
  return snippet.replaceAll('__API_ORIGIN__', origin);
};
const headerValue = (conf, name) => new RegExp(`add_header ${name} "([^"]*)" always;`).exec(conf)?.[1];

describe('web container security headers (SEC-04)', () => {
  it('includes the headers in EVERY location (nginx does not inherit add_header into a location that sets its own)', () => {
    const locations = nginx.match(/location [^{]+\{[^}]*\}/g) || [];
    expect(locations.length).toBeGreaterThanOrEqual(3);
    for (const block of locations) expect(block, block.split('\n')[0]).toContain('include /etc/nginx/snippets/security-headers.conf;');
  });

  it('sets each header with `always`, so error responses carry them too', () => {
    const rendered = render('http://localhost:4000/api/v1');
    expect(headerValue(rendered, 'X-Content-Type-Options')).toBe('nosniff');
    expect(headerValue(rendered, 'X-Frame-Options')).toBe('DENY');
    expect(headerValue(rendered, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headerValue(rendered, 'Permissions-Policy')).toContain('camera=()');
    expect(headerValue(rendered, 'Content-Security-Policy')).toBeTruthy();
  });

  it('the CSP forbids framing, plugins and inline scripts, and names no wildcard source', () => {
    const csp = headerValue(render('http://localhost:4000/api/v1'), 'Content-Security-Policy');
    const directive = (name) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `));
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(directive('default-src')).toBe("default-src 'self'");
    expect(directive('script-src')).toBe("script-src 'self'");
    expect(directive('base-uri')).toBe("base-uri 'self'");
    expect(csp).not.toMatch(/(^|\s)\*(\s|;|$)/);
    expect(csp).not.toContain('unsafe-eval');
  });

  it('lets the app run: its own API origin for requests; fonts are served by the app itself, so no third-party font host is allowed', () => {
    const csp = headerValue(render('https://api.example.com/api/v1'), 'Content-Security-Policy');
    expect(csp).toContain("connect-src 'self' https://api.example.com;");
    expect(csp).not.toContain('__API_ORIGIN__');
    expect(csp).not.toContain('fonts.googleapis.com');
    expect(csp).not.toContain('fonts.gstatic.com');
    expect(csp).toContain("font-src 'self'");
  });

  it('the Dockerfile renders the API origin from the same build argument Vite uses and installs the snippet', () => {
    expect(dockerfile).toContain('$VITE_API_URL');
    expect(dockerfile).toContain('s#__API_ORIGIN__#');
    expect(dockerfile).toMatch(/COPY --from=build \/app\/security-headers\.rendered\.conf \/etc\/nginx\/snippets\/security-headers\.conf/);
  });

  it('does not announce the nginx version', () => {
    expect(nginx).toContain('server_tokens off;');
  });
});
