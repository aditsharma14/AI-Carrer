import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { flattenPages } from '../../shared/hooks/usePagination';
import { candidatesApi } from './api';

export function useRankedCandidates(/** @type {any} */ jobId, sort = 'score') {
  const query = useInfiniteQuery({
    queryKey: ['job', jobId, 'candidates', sort],
    queryFn: ({ pageParam }) => candidatesApi.listRanked(jobId, { cursor: pageParam, sort }),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !!jobId,
  });
  return flattenPages(query);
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
      refresh();
      toast.success(`Moved to ${application.status}`);
    },
    onError: (err) => {
      refresh();
      toast.error(err.message || 'Could not change the status');
    },
  });
}

export function useCandidateSummary(/** @type {any} */ jobId) {
  return useMutation({
    mutationFn: (candidateId) => candidatesApi.getSummary(jobId, candidateId),
  });
}
