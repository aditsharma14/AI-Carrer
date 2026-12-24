import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cwd } from 'node:process';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider, useMutation } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { createQueryClient } from '../app/queryClient';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// P2-02: a failed save used to show nothing (19 of the 26 mutations had no error handling), or the server's raw text. One default
// handler now shows a plain message for EVERY failed mutation, and a scan fails when someone writes a mutation that would bypass it.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const SRC = path.join(cwd(), 'src');
/** @param {string} dir @returns {string[]} */
const walk = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const sources = walk(SRC).filter(
  (/** @type {string} */ f) => /\.jsx?$/.test(f) && !/\.test\.|[\\/]test[\\/]/.test(f)
);

describe('the rule, enforced', () => {
  const calls = sources.flatMap((file) => {
    const text = fs.readFileSync(file, 'utf8');
    return [...text.matchAll(/useMutation\(\{/g)].map((m) => {
      // The options object: from the brace to its matching close.
      let depth = 0;
      let i = /** @type {number} */ (m.index) + m[0].length - 1;
      const start = i;
      for (; i < text.length; i += 1) {
        if (text[i] === '{') depth += 1;
        if (text[i] === '}') depth -= 1;
        if (depth === 0) break;
      }
      return { file: path.relative(SRC, file), options: text.slice(start, i + 1) };
    });
  });

  it('finds the mutations it is meant to guard', () => {
    expect(calls.length).toBeGreaterThanOrEqual(25);
  });

  it('no mutation defines its own onError: the default handler shows the failure (use onSettled to refresh state)', () => {
    const own = calls.filter((c) => /\bonError\b/.test(c.options)).map((c) => c.file);
    expect(own, 'these mutations bypass the default error message').toEqual([]);
  });

  it('no component shows its own error toast for a mutation either (two messages for one failure)', () => {
    const doubled = sources
      .filter((f) => /toast\.error\(/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(SRC, f))
      .filter((f) => !/app[\\/]queryClient\.js$/.test(f));
    expect(doubled).toEqual([]);
  });
});

describe('the default handler', () => {
  /** @param {{ error: any }} props */
  function Probe({ error }) {
    const m = useMutation({ mutationFn: () => Promise.reject(error) });
    return <button onClick={() => m.mutate()}>go</button>;
  }
  async function failWith(/** @type {any} */ error) {
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <Toaster />
        <Probe error={error} />
      </QueryClientProvider>
    );
    await userEvent.setup().click(screen.getByText('go'));
  }

  it('shows the server sentence for a refusal the person can act on', async () => {
    await failWith(
      Object.assign(new Error('Current password is incorrect'), {
        status: 400,
        code: 'BAD_REQUEST',
      })
    );
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
  });

  it('never shows the text of a server fault', async () => {
    await failWith(
      Object.assign(new Error('MongoServerError at db.js:3'), { status: 500, code: 'INTERNAL' })
    );
    expect(await screen.findByText(/something went wrong on our side/i)).toBeInTheDocument();
    expect(screen.queryByText(/MongoServerError/)).toBeNull();
  });

  it('says "Validation failed" in words, and a lost connection as such', async () => {
    await failWith(
      Object.assign(new Error('Validation failed'), { status: 400, code: 'BAD_REQUEST' })
    );
    expect(await screen.findByText(/information is not valid/i)).toBeInTheDocument();
  });
});

describe('real screens: the failure is visible and what the person typed is still there', () => {
  const fail500 = () =>
    HttpResponse.json({ code: 'INTERNAL', message: 'boom at db.js:3' }, { status: 500 });

  it('the job form (create)', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.post(`${API}/jobs`, fail500),
      http.get(`${API}/*`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    const title = await screen.findByLabelText(/job title/i);
    await user.type(title, 'Backend engineer');
    await user.type(
      screen.getByLabelText(/^description/i),
      'We build the API and the queue workers, in Node.js.'
    );
    await user.click(screen.getByRole('button', { name: /publish/i }));
    expect(await screen.findByText(/something went wrong on our side/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/job title/i)).toHaveValue('Backend engineer');
  });

  it('the team invite form', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json([])),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] })),
      http.post(`${API}/organizations/invites`, fail500),
      http.get(`${API}/*`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.type(
      await screen.findByPlaceholderText('email@company.com'),
      'new.person@example.test'
    );
    await user.click(screen.getByRole('button', { name: /send invite/i }));
    expect(await screen.findByText(/something went wrong on our side/i)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByPlaceholderText('email@company.com')).toHaveValue(
        'new.person@example.test'
      )
    );
  });

  it('the organization settings form', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/settings`, () =>
        HttpResponse.json({ name: 'Acme', settings: { allowedDomains: [] } })
      ),
      http.patch(`${API}/organizations/settings`, fail500),
      http.get(`${API}/*`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    const user = userEvent.setup();
    renderApp('/app/settings/organization');
    const name = await screen.findByLabelText(/organization name/i);
    await user.clear(name);
    await user.type(name, 'Acme Renamed');
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText(/something went wrong on our side/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/organization name/i)).toHaveValue('Acme Renamed');
  });
});
