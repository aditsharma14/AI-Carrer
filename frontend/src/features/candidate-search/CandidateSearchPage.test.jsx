import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../../app/queryClient';

// CAR-2: a search looks at the newest 500 applications. When older ones were left out the screen says so, and how to search them.
vi.mock('./api', () => ({ candidateSearchApi: { search: vi.fn() } }));
vi.mock('../jobs/hooks', () => ({
  useJobs: () => ({ items: [{ id: 'j1', title: 'Data Engineer', status: 'open' }] }),
}));

import { candidateSearchApi } from './api';
import { CandidateSearchPage } from './CandidateSearchPage';

async function searchWith(/** @type {object} */ answer) {
  /** @type {any} */ (candidateSearchApi.search).mockResolvedValue({
    items: [],
    nameMatches: [],
    degraded: null,
    ...answer,
  });
  render(
    <QueryClientProvider client={createQueryClient({ retryQueries: false })}>
      <MemoryRouter>
        <CandidateSearchPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await userEvent.type(screen.getByRole('textbox'), 'python');
  await userEvent.click(screen.getByRole('button', { name: 'Search' }));
}

describe('CandidateSearchPage: a search that left older applicants out', () => {
  it('says how many applicants were searched and how many older applications were left out', async () => {
    await searchWith({ searched: 500, olderLeftOut: 1500 });
    expect(
      await screen.findByText(
        /Searched the newest 500 applicants\. 1500 older applications were left out/
      )
    ).toBeInTheDocument();
  });

  it('says nothing when nobody was left out', async () => {
    await searchWith({ searched: 80, olderLeftOut: 0 });
    expect(await screen.findByText('No candidates match')).toBeInTheDocument();
    expect(screen.queryByText(/left out/)).not.toBeInTheDocument();
  });
});
