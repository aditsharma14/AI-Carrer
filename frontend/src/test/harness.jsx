import { render } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../app/queryClient';
import { MemoryRouter } from 'react-router-dom';
import { MotionProvider } from '../app/MotionProvider';
import { AuthProvider } from '../features/auth/AuthContext';
import { OrgProvider } from '../features/organizations/OrgContext';
import { AppRouter } from '../app/router';
import { clearAccessToken } from '../features/auth/tokenStore';

/**
 * The whole app (real providers and router) at a URL, for use with the fake API in msw.js.
 * @param {string} route
 * @param {{ keepStorage?: boolean }} [options] keepStorage: a second visit by the same browser (what the page remembers stays)
 */
export function renderApp(route, { keepStorage = false } = {}) {
  if (!keepStorage) localStorage.clear();
  clearAccessToken();
  const client = createQueryClient({ retryQueries: false, staleTime: 0 });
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
