import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { MotionProvider } from '../app/MotionProvider';
import { AuthProvider } from '../features/auth/AuthContext';
import { OrgProvider } from '../features/organizations/OrgContext';
import { AppRouter } from '../app/router';
import { clearAccessToken } from '../features/auth/tokenStore';

/**
 * The whole app (real providers and router) at a URL, for use with the fake API in msw.js.
 * @param {string} route
 */
export function renderApp(route) {
  localStorage.clear();
  clearAccessToken();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MotionProvider>
        <MemoryRouter initialEntries={[route]}>
          <AuthProvider>
            <OrgProvider>
              <AppRouter />
            </OrgProvider>
          </AuthProvider>
        </MemoryRouter>
      </MotionProvider>
    </QueryClientProvider>
  );
}
