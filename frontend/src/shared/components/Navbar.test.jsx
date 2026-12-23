import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Navbar } from './Navbar';

const logout = vi.fn();
const switchOrg = vi.fn();
let memberships = [{ orgId: 'o1', orgName: 'Acme' }];

vi.mock('../../features/auth/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Priya Rao', email: 'priya@example.com' }, logout }),
}));
// The bell has its own queries and links; src/test/notifications.integration.test.jsx covers it in the real app.
vi.mock('../../features/notifications/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('../../features/organizations/OrgContext', () => ({
  useOrg: () => ({ orgName: 'Acme', memberships, activeOrgId: 'o1', switchOrg }),
}));

describe('Navbar', () => {
  beforeEach(() => {
    logout.mockClear();
    switchOrg.mockClear();
    memberships = [{ orgId: 'o1', orgName: 'Acme' }];
  });

  it('shows the organization name as text when there is only one', () => {
    render(<Navbar onMenuClick={() => {}} />);
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /acme/i })).not.toBeInTheDocument();
  });

  it('opens the account menu from the keyboard, shows who is signed in, and logs out', async () => {
    const user = userEvent.setup();
    render(<Navbar onMenuClick={() => {}} />);
    const trigger = screen.getByRole('button', { name: /account menu/i });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('priya@example.com')).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /log out/i }));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('closes the account menu with Escape and returns focus to its button', async () => {
    const user = userEvent.setup();
    render(<Navbar onMenuClick={() => {}} />);
    const trigger = screen.getByRole('button', { name: /account menu/i });
    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('lets a person in several organizations switch between them', async () => {
    memberships = [
      { orgId: 'o1', orgName: 'Acme' },
      { orgId: 'o2', orgName: 'Globex' },
    ];
    const user = userEvent.setup();
    render(<Navbar onMenuClick={() => {}} />);
    await user.click(screen.getByRole('button', { name: /acme/i }));
    await user.click(screen.getByRole('menuitem', { name: 'Globex' }));
    expect(switchOrg).toHaveBeenCalledWith('o2');
  });

  it('opens the sidebar from the menu button', async () => {
    const onMenuClick = vi.fn();
    render(<Navbar onMenuClick={onMenuClick} />);
    await userEvent.click(screen.getByRole('button', { name: /open menu/i }));
    expect(onMenuClick).toHaveBeenCalled();
  });

  it('has a search button that opens the command palette', async () => {
    const opened = vi.fn();
    document.addEventListener('open-command-palette', opened);
    render(<Navbar onMenuClick={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: /search pages and actions/i }));
    expect(opened).toHaveBeenCalledTimes(1);
    document.removeEventListener('open-command-palette', opened);
  });

  it('has the theme toggle', () => {
    render(<Navbar onMenuClick={() => {}} />);
    expect(screen.getByRole('button', { name: /theme:/i })).toBeInTheDocument();
  });
});
