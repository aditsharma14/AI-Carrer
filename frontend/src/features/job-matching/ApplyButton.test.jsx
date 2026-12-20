import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('./hooks', () => ({ useApplyToJob: vi.fn() }));
vi.mock('../resumes/hooks', () => ({ useResumes: vi.fn() }));

import { useApplyToJob } from './hooks';
import { useResumes } from '../resumes/hooks';
import { ApplyButton } from './ApplyButton';

const mutate = vi.fn();
function setup({ apply = {}, resumes = [{ id: 'r1' }], isLoading = false } = {}) {
  /** @type {any} */ (useApplyToJob).mockReturnValue({
    mutate,
    isPending: false,
    isSuccess: false,
    isError: false,
    error: null,
    ...apply,
  });
  /** @type {any} */ (useResumes).mockReturnValue({ items: resumes, isLoading });
  return render(
    <MemoryRouter>
      <ApplyButton jobId="job-1" />
    </MemoryRouter>
  );
}

describe('ApplyButton states', () => {
  beforeEach(() => vi.clearAllMocks());

  it('ready: shows Apply and sends the application when clicked', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('applied: confirms the application was sent and offers no second Apply', () => {
    setup({ apply: { isSuccess: true } });
    expect(screen.getByRole('status')).toHaveTextContent(/application sent/i);
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
  });

  it('already applied (409): says so, with no Apply button', () => {
    setup({
      apply: {
        isError: true,
        error: { status: 409, message: 'You have already applied to this job' },
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent(/already applied/i);
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
  });

  it('no resume (known from the resume list): asks for one and links to the resumes page, without calling the server', () => {
    setup({ resumes: [] });
    expect(screen.getByRole('status')).toHaveTextContent(/add a resume/i);
    expect(screen.getByRole('link', { name: 'Add a resume' })).toHaveAttribute(
      'href',
      '/app/resumes'
    );
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('no resume (server 400 about a resume): same state', () => {
    setup({
      apply: { isError: true, error: { status: 400, message: 'Upload a resume before applying' } },
    });
    expect(screen.getByRole('link', { name: 'Add a resume' })).toBeInTheDocument();
  });

  it('another failure keeps the button and shows the server message', () => {
    setup({ apply: { isError: true, error: { status: 500, message: 'Something broke' } } });
    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Something broke');
  });

  it('while the resume list is loading the button is disabled, not replaced by "no resume"', () => {
    setup({ resumes: [], isLoading: true });
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    expect(screen.queryByText(/add a resume/i)).not.toBeInTheDocument();
  });
});
