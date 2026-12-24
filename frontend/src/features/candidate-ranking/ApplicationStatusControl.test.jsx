import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./hooks', () => ({ useUpdateApplicationStatus: vi.fn() }));
vi.mock('../organizations/OrgContext', () => ({ useOrg: () => ({ role: 'recruiter' }) }));

import { useUpdateApplicationStatus } from './hooks';
import { ApplicationStatusControl } from './ApplicationStatusControl';

const mutate = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  /** @type {any} */ (useUpdateApplicationStatus).mockReturnValue({ mutate, isPending: false });
});

const renderControl = (/** @type {any} */ status) =>
  render(<ApplicationStatusControl jobId="job-1" applicationId="app-1" status={status} />);

describe('ApplicationStatusControl', () => {
  it('shows the current stage and offers only the moves the server allows', () => {
    renderControl('applied');
    expect(screen.getByText('Applied')).toBeInTheDocument();
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Move to…', 'Screening', 'Rejected']);
  });

  it('Move is disabled until a stage is chosen, then sends that stage for this application', async () => {
    renderControl('applied');
    const move = screen.getByRole('button', { name: 'Move' });
    expect(move).toBeDisabled();

    await userEvent.selectOptions(screen.getByLabelText('Move to stage'), 'screening');
    await userEvent.click(move);

    expect(mutate).toHaveBeenCalledWith(
      { applicationId: 'app-1', status: 'screening', expectedStatus: 'applied' },
      expect.any(Object)
    );
  });

  it('a final stage shows no control at all', () => {
    renderControl('hired');
    expect(screen.getByText('Hired')).toBeInTheDocument();
    expect(screen.getByText('Final')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
  });

  it('renders nothing when the row has no application (for example a comparison view)', () => {
    const { container } = render(
      <ApplicationStatusControl jobId="job-1" applicationId={undefined} status={undefined} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
