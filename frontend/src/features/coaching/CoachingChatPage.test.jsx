import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./hooks', () => ({ useCoachingChat: vi.fn() }));

import { useCoachingChat } from './hooks';
import { CoachingChatPage } from './CoachingChatPage';
import { NAV_BY_ROLE } from '../dashboard/navConfig';
import routerSource from '../../app/router.jsx?raw';

const sendMessage = vi.fn();
function setup(/** @type {any} */ { messages = [], isSending = false } = {}) {
  /** @type {any} */ (useCoachingChat).mockReturnValue({ messages, sendMessage, isSending });
  return render(<CoachingChatPage />);
}

describe('CoachingChatPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows an empty state and a disabled Send until something is typed', () => {
    setup();
    expect(screen.getByText('Start a conversation')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send/i })).toBeDisabled();
  });

  it('sends the typed message and clears the box', async () => {
    setup();
    const box = screen.getByLabelText('Your message');
    await userEvent.type(box, '  How do I prepare for backend roles?  ');
    await userEvent.click(screen.getByRole('button', { name: /send/i }));

    expect(sendMessage).toHaveBeenCalledWith('How do I prepare for backend roles?');
    expect(box).toHaveValue('');
  });

  it('Enter sends, Shift+Enter does not', async () => {
    setup();
    const box = screen.getByLabelText('Your message');
    await userEvent.type(box, 'one{Shift>}{Enter}{/Shift}two');
    expect(sendMessage).not.toHaveBeenCalled();
    await userEvent.type(box, '{Enter}');
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('renders the conversation in order, and a typing note while waiting', () => {
    setup({
      messages: [
        { role: 'user', text: 'Hello coach' },
        { role: 'assistant', text: 'Hello! What role are you aiming for?' },
      ],
      isSending: true,
    });
    const log = screen.getByRole('log');
    expect(log).toHaveTextContent('Hello coach');
    expect(log).toHaveTextContent('What role are you aiming for?');
    expect(log).toHaveTextContent('The coach is typing');
    expect(screen.queryByText('Start a conversation')).not.toBeInTheDocument();
  });

  it('does not send a second message while one is in flight', async () => {
    setup({ isSending: true });
    await userEvent.type(screen.getByLabelText('Your message'), 'again{Enter}');
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('the coach is reachable (PROD-01)', () => {
  it('the seeker navigation links to /app/coach and the router defines that route', () => {
    expect(
      NAV_BY_ROLE.seeker.some((item) => item.to === '/app/coach' && item.label === 'Career Coach')
    ).toBe(true);
    expect(routerSource).toContain('path="coach"');
    expect(routerSource).toContain('<CoachingChatPage />');
  });
});
