// Shared harness for the screen-level tests (R-17): renders a routed page with the providers it needs, with the network replaced by
// a handler the test controls. Nothing here talks to a server.
import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// What every mocked axios call does; tests replace it per case. Receives (method, url, config).
export const network = { handler: () => Promise.resolve({ data: [] }) };
/** @type {any[]} */
export const calls = [];
export const session = { role: 'recruiter' };
export const axiosMock = Object.fromEntries(
  ['get', 'post', 'put', 'patch', 'delete'].map((m) => [
    m,
    vi.fn((/** @type {any} */ url, /** @type {any[]} */ ...rest) => {
      calls.push(`${m.toUpperCase()} ${url}`);
      return /** @type {any} */ (network).handler(m, url, rest);
    }),
  ])
);

export const networkError = () =>
  Promise.reject(
    Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', isAxiosError: true })
  );
export const serverError = () =>
  Promise.reject(
    Object.assign(new Error('Request failed with status code 500'), {
      isAxiosError: true,
      response: { status: 500, data: { code: 'INTERNAL', message: 'Internal server error' } },
    })
  );

export function renderScreen(
  /** @type {any} */ Page,
  /** @type {any} */ { path = '/', url = '/' } = {}
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={<Page />} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
