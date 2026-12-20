import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('./hooks', () => ({
  useDeleteResume: vi.fn(),
  useResume: vi.fn(),
  useRequestReview: vi.fn(),
  useRequestAtsScore: vi.fn(),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import toast from 'react-hot-toast';
import { useDeleteResume } from './hooks';
import { DeleteResumeControl } from './ResumeDetailPage';

const mutateAsync = vi.fn();
function renderControl() {
  return render(
    <MemoryRouter initialEntries={['/app/resumes/r1']}>
      <Routes>
        <Route path="/app/resumes/:resumeId" element={<DeleteResumeControl resumeId="r1" />} />
        <Route path="/app/resumes" element={<p>resume list page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('DeleteResumeControl', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    /** @type {any} */ (useDeleteResume).mockReturnValue({ mutateAsync, isPending: false });
  });

  it('needs a confirmation: the first click only asks', async () => {
    renderControl();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm delete' })).toBeInTheDocument();
  });

  it('Cancel puts it back without deleting', async () => {
    renderControl();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('confirming deletes the resume and returns to the list', async () => {
    mutateAsync.mockResolvedValue('');
    renderControl();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));

    expect(mutateAsync).toHaveBeenCalledWith('r1');
    expect(await screen.findByText('resume list page')).toBeInTheDocument();
  });

  it('when the server refuses (409, an application uses it) it shows that message and stays on the page', async () => {
    mutateAsync.mockRejectedValue(
      new Error('This resume is attached to a job application and cannot be deleted')
    );
    renderControl();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'This resume is attached to a job application and cannot be deleted'
      )
    );
    expect(screen.queryByText('resume list page')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument(); // back to the first step
  });
});
