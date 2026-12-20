import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from './Sidebar';

vi.mock('../../features/organizations/OrgContext', () => ({ useOrg: () => ({ role: 'seeker' }) }));

const setup = (props = {}) => {
  const onClose = vi.fn();
  render(
    <MemoryRouter initialEntries={['/app/dashboard']}>
      <Sidebar mobileOpen={false} onClose={onClose} {...props} />
    </MemoryRouter>
  );
  return { onClose };
};

describe('Sidebar', () => {
  it('lists the pages for the role and marks the current one', () => {
    setup();
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByRole('link', { name: 'Resumes' })).toHaveAttribute(
      'href',
      '/app/resumes'
    );
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  it('on a small screen the menu is a dialog: it is named, closes with Escape, and closes after a link is followed', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ mobileOpen: true });
    const dialog = screen.getByRole('dialog', { name: /navigation menu/i });
    expect(within(dialog).getByRole('link', { name: 'Resumes' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(within(dialog).getByRole('link', { name: 'Resumes' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('has the close button inside the dialog', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ mobileOpen: true });
    await user.click(screen.getByRole('button', { name: /close menu/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows no dialog while closed', () => {
    setup();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
