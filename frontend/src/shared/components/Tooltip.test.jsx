import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tooltip } from './Tooltip';

describe('Tooltip', () => {
  it('shows its text when the button is focused from the keyboard, and hides on Escape', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip label="Notifications">
        <button type="button" aria-label="Notifications">
          bell
        </button>
      </Tooltip>
    );
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await user.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Notifications');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows on hover', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip label="Switch theme">
        <button type="button">t</button>
      </Tooltip>
    );
    await user.hover(screen.getByRole('button'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Switch theme');
  });
});
