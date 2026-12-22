import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../api/axiosClient', () => ({ axiosClient: { get: vi.fn() } }));

import { axiosClient } from '../api/axiosClient';
import { useAiAction } from './useAiAction';

// Known limitation (docs/KNOWN_LIMITATIONS.md): when a worker dies holding a job, the row stays `processing` until its lease runs out (default
// 10 minutes), then the sweeper puts it back to `queued`. For that whole window the page must keep showing the job as in progress: no failure,
// no give-up, no "result" - and it must finish normally when the job is finally done.
describe('a job that stays processing for longer than the default lease (10 minutes)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    vi.mocked(axiosClient.get).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('is still shown as in progress after 12 minutes of `processing` and `queued`, then completes', async () => {
    const t0 = Date.now();
    let polls = 0;
    vi.mocked(axiosClient.get).mockImplementation(async () => {
      polls += 1;
      const minutes = (Date.now() - t0) / 60000;
      if (minutes < 10.5) return { data: { id: 'j1', status: 'processing' } }; // the dead worker's lease
      if (minutes < 12)
        return {
          data: {
            id: 'j1',
            status: 'queued',
            lastError: 'the worker holding this job was lost (its lease ran out); queued again',
          },
        }; // swept
      return { data: { id: 'j1', status: 'done', result: { score: 71 } } };
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const wrapper = (/** @type {any} */ { children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useAiAction(async () => ({ jobId: 'j1' })), { wrapper });

    await act(async () => {
      result.current.trigger();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(result.current.isPolling).toBe(true);

    for (const minute of [1, 5, 9, 10, 11]) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000 * (minute - (Date.now() - t0) / 60000) + 0);
      });
      expect(result.current.isPolling, `still polling at minute ${minute}`).toBe(true);
      expect(result.current.error, `no error at minute ${minute}`).toBeFalsy();
      expect(result.current.result, `no result at minute ${minute}`).toBeNull();
    }
    expect(polls).toBeGreaterThan(300); // it never stopped asking

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000);
    });
    expect(result.current.result).toEqual({ score: 71 });
    expect(result.current.isPolling).toBe(false);
    expect(result.current.error).toBeFalsy();
  });
});
