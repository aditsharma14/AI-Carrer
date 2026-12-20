import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { flattenPages } from '../../shared/hooks/usePagination';
import { jobMatchingApi } from './api';

export function useJobMatches(/** @type {any} */ search) {
  const query = useInfiniteQuery({
    queryKey: ['job-matches', search],
    queryFn: ({ pageParam }) => jobMatchingApi.listMatches({ cursor: pageParam, search }),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  return flattenPages(query);
}

// No toast here: ApplyButton shows the outcome (applied, already applied, no resume) in place.
export function useApplyToJob(/** @type {any} */ jobId) {
  return useMutation({ mutationFn: () => jobMatchingApi.apply(jobId) });
}

export function useJobMatch(/** @type {any} */ jobId) {
  return useQuery({
    queryKey: ['job-match', jobId],
    queryFn: () => jobMatchingApi.getJobMatch(jobId),
    enabled: !!jobId,
  });
}
