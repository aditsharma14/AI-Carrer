import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { resumesApi } from './api';
import { flattenPages } from '../../shared/hooks/usePagination';
import { useAiAction } from '../../shared/hooks/useAiAction';

// While any listed resume is still being parsed (status 'processing'), re-read the list
// every few seconds so it flips to 'parsed' by itself; otherwise do not poll.
const PARSE_POLL_MS = 3000;
export function parsePollInterval(/** @type {any} */ query) {
  const pages = query.state.data?.pages ?? [];
  return pages.some((/** @type {any} */ page) =>
    page.items?.some((/** @type {any} */ resume) => resume.status === 'processing')
  )
    ? PARSE_POLL_MS
    : false;
}

export function useResumes() {
  const query = useInfiniteQuery({
    queryKey: ['resumes'],
    queryFn: ({ pageParam }) => resumesApi.list({ cursor: pageParam }),
    initialPageParam: undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor || undefined,
    refetchInterval: parsePollInterval,
  });
  return { ...query, ...flattenPages(query) };
}

export function useResume(/** @type {any} */ resumeId) {
  return useQuery({
    queryKey: ['resumes', resumeId],
    queryFn: () => resumesApi.get(resumeId),
    enabled: !!resumeId,
  });
}

export function useUploadResume() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: resumesApi.upload,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['resumes'] });
      toast.success('Resume uploaded — parsing now');
    },
  });
}

export function useCreateManualResume() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: resumesApi.createManual,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['resumes'] });
      toast.success('Resume saved');
    },
  });
}

export function useUpdateResume(/** @type {any} */ resumeId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload) => resumesApi.update(resumeId, payload),
    onSuccess: (resume) => {
      queryClient.setQueryData(['resumes', resumeId], resume);
      queryClient.invalidateQueries({ queryKey: ['resumes'] });
      toast.success('Resume updated');
    },
  });
}

// The server refuses (409) while a job application still uses the resume; the caller
// shows that message, so there is no generic error toast here.
export function useDeleteResume() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (resumeId) => resumesApi.remove(resumeId),
    onSuccess: (_data, resumeId) => {
      queryClient.removeQueries({ queryKey: ['resumes', resumeId] });
      queryClient.invalidateQueries({ queryKey: ['resumes'] });
      toast.success('Resume deleted');
    },
  });
}

export function useRequestAtsScore(/** @type {any} */ resumeId) {
  return useAiAction((/** @type {any} */ jobId) => resumesApi.requestAtsScore(resumeId, jobId));
}

export function useRequestReview(/** @type {any} */ resumeId) {
  return useAiAction(() => resumesApi.requestReview(resumeId));
}
