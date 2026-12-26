import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { flattenPages } from '../../shared/hooks/usePagination';
import { messageFor } from '../../shared/api/errorMessages';
import { candidatesApi } from './api';

export function useRankedCandidates(/** @type {any} */ jobId, sort = 'score') {
  const query = useInfiniteQuery({
    queryKey: ['job', jobId, 'candidates', sort],
    queryFn: ({ pageParam }) => candidatesApi.listRanked(jobId, { cursor: pageParam, sort }),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !!jobId,
  });
  const queryClient = useQueryClient();
  const result = flattenPages(query);
  // Matching can run between two pages: the server then refuses the next page (RANKING_CHANGED) rather than skip or repeat people. Start again
  // from the top, and say so.
  async function loadMore() {
    const next = await query.fetchNextPage();
    if (/** @type {any} */ (next.error)?.code === 'RANKING_CHANGED') {
      toast(messageFor(next.error));
      await queryClient.resetQueries({ queryKey: ['job', jobId, 'candidates', sort] });
    }
    return next;
  }
  const pages = query.data?.pages ?? [];
  // Every applicant without a score, as the server counts them: the rows on screen are only the pages loaded so far.
  return {
    ...result,
    loadMore,
    unrankedTotal: pages.length ? pages[pages.length - 1].unrankedTotal : undefined,
  };
}

export function useCandidate(/** @type {any} */ candidateId, /** @type {any} */ jobId) {
  return useQuery({
    queryKey: ['candidate', candidateId, jobId],
    queryFn: () => candidatesApi.getCandidate(candidateId, { jobId }),
    enabled: !!candidateId,
  });
}

// After any attempt (success or a refused move) re-read the list and the detail, so the
// screen shows what the server now holds: on a 409 someone else may have moved it.
export function useUpdateApplicationStatus(/** @type {any} */ jobId) {
  const queryClient = useQueryClient();
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['job', jobId, 'candidates'] });
    queryClient.invalidateQueries({ queryKey: ['candidate'] });
  };
  return useMutation({
    mutationFn: (/** @type {any} */ { applicationId, status, expectedStatus }) =>
      candidatesApi.updateStatus(jobId, applicationId, status, expectedStatus),
    onSuccess: (application) => {
      toast.success(`Moved to ${application.status}`);
    },
    // A refused move (someone else moved it first) still shows the real state.
    onSettled: refresh,
  });
}

export function useCandidateSummary(/** @type {any} */ jobId) {
  return useMutation({
    mutationFn: (candidateId) => candidatesApi.getSummary(jobId, candidateId),
  });
}
