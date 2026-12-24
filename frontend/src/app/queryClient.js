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
  const message =
    typeof mutation?.meta?.errorMessage === 'string'
      ? mutation.meta.errorMessage
      : messageToShow(error);
  toast.error(message, { id: `mutation-error:${message}` });
}

/** @param {{ retryQueries?: number | false, staleTime?: number }} [options] */
export function createQueryClient({ retryQueries = 1, staleTime = 30_000 } = {}) {
  return new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => reportMutationError(error, mutation),
    }),
    defaultOptions: {
      queries: {
        staleTime,
        retry: retryQueries,
        refetchOnWindowFocus: false,
      },
    },
  });
}

export const queryClient = createQueryClient();
