import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../features/auth/AuthContext';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';

// Enforced once at the route level rather than per-component — a forgotten
// `if (!user) return null` inside one page is a real vulnerability class; a
// missing route guard means the route renders nothing at all.
export function RequireAuth() {
  const { status, retrySession } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div className="flex h-screen items-center justify-center">
        <Skeleton className="h-8 w-8 rounded-full" />
      </div>
    );
  }

  // The server could not be asked: the session may be fine. Say so, keep the page, let the person try again.
  if (status === 'reconnecting') {
    return (
      <div className="flex h-screen items-center justify-center" role="status">
        <ErrorState
          title="Reconnecting…"
          description="We could not reach the server to check your sign-in. You have not been signed out."
          onRetry={retrySession}
        />
      </div>
    );
  }

  if (status === 'anonymous') {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <Outlet />;
}
