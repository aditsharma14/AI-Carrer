import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackWidget } from './FeedbackWidget';
import { feedbackApi } from './api';

vi.mock('./api', () => ({ feedbackApi: { submit: vi.fn() } }));

const renderAt = (path = '/app/job-matching') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <FeedbackWidget />
    </MemoryRouter>
  );

describe('FeedbackWidget', () => {
  beforeEach(() => {
    /** @type {any} */ (feedbackApi.submit).mockReset();
  });

  it('is a button until opened, and opens a dialog with a message box', async () => {
    renderAt();
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /feedback/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText(/what would you like to tell us/i)).toBeInTheDocument();
  });

  it('will not send an empty message', async () => {
    renderAt();
    await userEvent.click(screen.getByRole('button', { name: /feedback/i }));
    await userEvent.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByText(/write a message/i)).toBeInTheDocument();
    expect(feedbackApi.submit).not.toHaveBeenCalled();
  });

  it('sends the message, the rating and the page it was written on, then says thanks', async () => {
    /** @type {any} */ (feedbackApi.submit).mockResolvedValue({ id: 'f1' });
    renderAt('/app/coach');
    await userEvent.click(screen.getByRole('button', { name: /feedback/i }));
    await userEvent.type(
      screen.getByLabelText(/what would you like to tell us/i),
      'The coach was helpful'
    );
    await userEvent.click(screen.getByRole('radio', { name: /4 out of 5/i }));
    await userEvent.click(screen.getByRole('button', { name: /send/i }));
    await waitFor(() =>
      expect(feedbackApi.submit).toHaveBeenCalledWith({
        message: 'The coach was helpful',
        rating: 4,
        page: '/app/coach',
      })
    );
    expect(await screen.findByText(/thank you/i)).toBeInTheDocument();
  });

  it('keeps what was typed and says so when sending fails', async () => {
    /** @type {any} */ (feedbackApi.submit).mockRejectedValue(new Error('Network down'));
    renderAt();
    await userEvent.click(screen.getByRole('button', { name: /feedback/i }));
    await userEvent.type(
      screen.getByLabelText(/what would you like to tell us/i),
      'Please keep this text'
    );
    await userEvent.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/network down/i);
    expect(screen.getByLabelText(/what would you like to tell us/i)).toHaveValue(
      'Please keep this text'
    );
  });

  it('closes with Escape', async () => {
    renderAt();
    await userEvent.click(screen.getByRole('button', { name: /feedback/i }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
