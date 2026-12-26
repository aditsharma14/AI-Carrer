import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../../app/queryClient';

// CAR-3: the candidate list is a page now. The screening table shows the first page and loads the next on request, instead of silently stopping
// at the first page.
vi.mock('../candidate-ranking/api', () => ({
  candidatesApi: { listRanked: vi.fn(), generateSummary: vi.fn() },
}));
vi.mock('../jobs/hooks', () => ({
  useJobs: () => ({
    items: [{ id: 'j1', title: 'Data Engineer' }],
    isError: false,
    refetch: vi.fn(),
  }),
}));

import { candidatesApi } from '../candidate-ranking/api';
import { AiScreeningPage } from './AiScreeningPage';

const row = (/** @type {number} */ i) => ({
  id: `u${i}`,
  applicationId: `a${i}`,
  name: `Person ${i}`,
  score: 90 - i,
  ranked: true,
  rank: i,
  status: 'applied',
  topSkills: [],
});

describe('AiScreeningPage: more than one page of candidates', () => {
  it('shows the first page, a Load more button, and the next page after it', async () => {
    /** @type {any} */ (candidatesApi.listRanked)
      .mockResolvedValueOnce({ items: [row(1), row(2)], nextCursor: 'next' })
      .mockResolvedValueOnce({ items: [row(3)], nextCursor: null });
    render(
      <QueryClientProvider client={createQueryClient({ retryQueries: false })}>
        <MemoryRouter initialEntries={['/app/screening?jobId=j1']}>
          <AiScreeningPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(await screen.findByText('Person 1')).toBeInTheDocument();
    expect(screen.queryByText('Person 3')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Person 3')).toBeInTheDocument();
    expect(candidatesApi.listRanked).toHaveBeenLastCalledWith('j1', {
      cursor: 'next',
      sort: 'score',
    });
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});
