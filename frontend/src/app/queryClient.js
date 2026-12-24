import { MutationCache, QueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { messageToShow } from '../shared/api/errorMessages';
import { NOT_A_MEMBER } from '../shared/api/axiosClient';

// One place decides what a failed save looks like (P2-02): every mutation that fails shows a plain message, whatever page or hook it came
// from, so a new mutation cannot fail silently. The same message twice is one toast. A mutation can say what to tell the person with
// `meta: { errorMessage }`; it cannot turn the message off (a test fails if one defines its own onError).
/** @param {unknown} error @param {{ meta?: Record<string, unknown> }} mutation */
export function reportMutationError(error, mutation) {
  // The organization context has already said that the person was removed (and moved them); a second, contradicting toast helps no one.
  if (/** @type {any} */ (error)?.message === NOT_A_MEMBER) return;
  // A mutation whose page shows the failure itself, as an alert beside the form (the login page), is not also announced as a toast.
  if (mutation?.meta?.shownInPage) return;
  const message =
    typeof mutation?.meta?.errorMessage === 'string'
      ? mutation.meta.errorMessage
      : messageToShow(error);
  toast.error(message, { id: `mutation-error:${message}` });
}

/** @param {{ retryQueries?: number | false, staleTime?: number }} [options] */
export function createQueryClient({ retryQueries = 1, staleTime = 30_000 } = {}) {
  /** @type {QueryClient} */
  const client = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        reportMutationError(error, mutation);
        // Refused for lack of permission: the role the page was built for may have changed (a demotion while it was open), so the roles
        // are read again and the page stops offering what the person may no longer do (S-2).
        if (/** @type {any} */ (error)?.status === 403) {
          client.invalidateQueries({ queryKey: ['memberships'] });
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime,
        retry: retryQueries,
        refetchOnWindowFocus: false,
      },
    },
  });
  return client;
}

export const queryClient = createQueryClient();
