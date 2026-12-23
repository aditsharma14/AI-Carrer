import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { flattenPages } from '../../shared/hooks/usePagination';
import { applicationsApi } from './api';

export function useMyApplications() {
  const query = useInfiniteQuery({
    queryKey: ['my-applications'],
    queryFn: ({ pageParam }) => applicationsApi.listMine({ cursor: pageParam }),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  return flattenPages(query);
}

export function useWithdrawApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (/** @type {any} */ applicationId) => applicationsApi.withdraw(applicationId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-applications'] });
      toast.success('Application withdrawn');
    },
    onError: (/** @type {any} */ error) => {
      // A recruiter may have moved it on meanwhile: show the real state.
      queryClient.invalidateQueries({ queryKey: ['my-applications'] });
      toast.error(error?.message || 'Could not withdraw this application.');
    },
  });
}
