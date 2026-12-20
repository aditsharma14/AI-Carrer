import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./hooks', () => ({ useCoachingChat: vi.fn() }));

import { useCoachingChat } from './hooks';
import { PendingApproval } from './PendingApproval';
import { CoachingChatPage } from './CoachingChatPage';

describe('PendingApproval', () => {
  const onDecide = vi.fn();
  beforeEach(() => vi.clearAllMocks());

  it('shows what is being asked and reports the decision the user makes', async () => {
    render(<PendingApproval description='Save the goal "Learn Docker"' onDecide={onDecide} />);
    expect(screen.getByRole('group', { name: 'Approval needed' })).toHaveTextContent(
      'Save the goal "Learn Docker"'
    );
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    expect(onDecide).toHaveBeenLastCalledWith('approve');
    await userEvent.click(screen.getByRole('button', { name: /reject/i }));
    expect(onDecide).toHaveBeenLastCalledWith('reject');
    expect(onDecide).toHaveBeenCalledTimes(2);
  });

  it('cannot be decided twice while the first decision is being sent', () => {
    render(<PendingApproval description="x" onDecide={onDecide} isDeciding />);
    expect(screen.getByRole('button', { name: /approve/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /reject/i })).toBeDisabled();
  });
});

describe('the chat page with a pending approval', () => {
  const decide = vi.fn();
  const base = {
    messages: [
      { role: 'assistant', text: 'I can do this for you, if you approve: Save the goal "G"' },
    ],
    sendMessage: vi.fn(),
    isSending: false,
    decide,
    isDeciding: false,
  };
  beforeEach(() => vi.clearAllMocks());

  it('shows approve and reject only while a run is pending, and passes the decision on', async () => {
    /** @type {any} */ (useCoachingChat).mockReturnValue({
      ...base,
      pending: { runId: 'r1', description: 'Save the goal "G"' },
    });
    const { rerender } = render(<CoachingChatPage />);
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    expect(decide).toHaveBeenCalledWith('approve');
    await userEvent.click(screen.getByRole('button', { name: /reject/i }));
    expect(decide).toHaveBeenCalledWith('reject');

    /** @type {any} */ (useCoachingChat).mockReturnValue({ ...base, pending: null });
    rerender(<CoachingChatPage />);
    expect(screen.queryByRole('group', { name: 'Approval needed' })).not.toBeInTheDocument();
  });
});
