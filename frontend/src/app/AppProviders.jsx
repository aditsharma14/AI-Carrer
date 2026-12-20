import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { LazyMotion, domAnimation } from 'framer-motion';
import { queryClient } from './queryClient';
import { AuthProvider } from '../features/auth/AuthContext';
import { OrgProvider } from '../features/organizations/OrgContext';
import { AppRouter } from './router';
import { ErrorBoundary } from '../shared/components/ErrorBoundary';

// Provider order matters: Auth must wrap Org (org membership lookup needs an
// authenticated user), and both must wrap the Router (route guards read both contexts).
// LazyMotion loads framer-motion's smaller feature set (animate, variants, exit, hover/tap, in-view) once, instead of every
// <motion.*> component bundling all of it; the components import `m as motion`. ErrorBoundary sits outermost so it catches throws from context providers too.
export function AppProviders() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domAnimation}>
          <BrowserRouter>
            <AuthProvider>
              <OrgProvider>
                <AppRouter />
              </OrgProvider>
            </AuthProvider>
          </BrowserRouter>
        </LazyMotion>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
