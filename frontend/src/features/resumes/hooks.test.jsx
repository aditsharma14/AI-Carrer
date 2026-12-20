import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('./api', () => ({ resumesApi: { update: vi.fn(), remove: vi.fn(), list: vi.fn() } }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import toast from 'react-hot-toast';
import { resumesApi } from './api';
import { useUpdateResume, useDeleteResume, parsePollInterval } from './hooks';

function setup(/** @type {any} */ hook) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = (/** @type {any} */ { children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, invalidate, ...renderHook(hook, { wrapper }) };
}

describe('useUpdateResume', () => {
  beforeEach(() => vi.clearAllMocks());

  it('patches the resume, puts the saved version in the cache and refreshes the list', async () => {
    const saved = { id: 'r1', title: 'New', structuredData: {} };
    /** @type {any} */ (resumesApi.update).mockResolvedValue(saved);
    const { result, queryClient, invalidate } = setup(() => useUpdateResume('r1'));

    await act(() => result.current.mutateAsync({ title: 'New' }));

    expect(resumesApi.update).toHaveBeenCalledWith('r1', { title: 'New' });
    expect(queryClient.getQueryData(['resumes', 'r1'])).toEqual(saved);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['resumes'] });
    expect(toast.success).toHaveBeenCalledWith('Resume updated');
  });
});

describe('useDeleteResume', () => {
  beforeEach(() => vi.clearAllMocks());

  it('deletes by id, drops the cached resume and refreshes the list', async () => {
    /** @type {any} */ (resumesApi.remove).mockResolvedValue('');
    const { result, queryClient, invalidate } = setup(() => useDeleteResume());
    queryClient.setQueryData(['resumes', 'r1'], { id: 'r1' });

    await act(() => result.current.mutateAsync('r1'));

    expect(resumesApi.remove).toHaveBeenCalledWith('r1');
    expect(queryClient.getQueryData(['resumes', 'r1'])).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['resumes'] });
  });

  it('on a refusal (409) it rejects with the server message and shows no success toast', async () => {
    /** @type {any} */ (resumesApi.remove).mockRejectedValue(
      Object.assign(
        new Error('This resume is attached to a job application and cannot be deleted'),
        { status: 409 }
      )
    );
    const { result } = setup(() => useDeleteResume());

    await act(async () => {
      await expect(result.current.mutateAsync('r1')).rejects.toThrow(
        /attached to a job application/
      );
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('parsePollInterval', () => {
  const query = (/** @type {any} */ items) => ({ state: { data: { pages: [{ items }] } } });
  it('polls every few seconds while a resume is processing, and stops once none is', () => {
    expect(parsePollInterval(query([{ status: 'parsed' }, { status: 'processing' }]))).toBe(3000);
    expect(parsePollInterval(query([{ status: 'parsed' }]))).toBe(false);
    expect(parsePollInterval({ state: {} })).toBe(false);
  });
});
