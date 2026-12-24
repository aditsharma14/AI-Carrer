import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../../app/queryClient';

vi.mock('./api', () => ({ candidatesApi: { updateStatus: vi.fn() } }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import toast from 'react-hot-toast';
import { candidatesApi } from './api';
import { useUpdateApplicationStatus } from './hooks';

function setup() {
  const queryClient = createQueryClient({ retryQueries: false });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = (/** @type {any} */ { children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useUpdateApplicationStatus('job-1'), { wrapper });
  return { ...hook, invalidate };
}

describe('useUpdateApplicationStatus', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends the move for this job, then refreshes the candidate list and detail and confirms', async () => {
    /** @type {any} */ (candidatesApi.updateStatus).mockResolvedValue({
      id: 'app-1',
      status: 'screening',
    });
    const { result, invalidate } = setup();

    act(() =>
      result.current.mutate(/** @type {any} */ ({ applicationId: 'app-1', status: 'screening' }))
    );

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Moved to screening'));
    expect(candidatesApi.updateStatus).toHaveBeenCalledWith(
      'job-1',
      'app-1',
      'screening',
      undefined
    ); // no expectedStatus unless the caller names one
    const keys = invalidate.mock.calls.map(([arg]) => /** @type {any} */ (arg).queryKey);
    expect(keys).toContainEqual(['job', 'job-1', 'candidates']);
    expect(keys).toContainEqual(['candidate']);
  });

  it('on a refused move (409) shows the server message and still refreshes, so the screen shows the real status', async () => {
    /** @type {any} */ (candidatesApi.updateStatus).mockRejectedValue(
      Object.assign(new Error("An application that is 'applied' cannot move to 'hired'."), {
        status: 409,
      })
    );
    const { result, invalidate } = setup();

    act(() =>
      result.current.mutate(/** @type {any} */ ({ applicationId: 'app-1', status: 'hired' }))
    );

    // Shown by the default handler (the client here is the production one).
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "An application that is 'applied' cannot move to 'hired'.",
        expect.anything()
      )
    );
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
  });
});
