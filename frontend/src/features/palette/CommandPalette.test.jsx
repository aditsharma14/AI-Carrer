import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { CommandPalette } from './CommandPalette';

let role = 'seeker';
vi.mock('../organizations/OrgContext', () => ({ useOrg: () => ({ role }) }));
const logout = vi.fn();
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ logout }) }));

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}
const setup = () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/app/dashboard']}>
      <CommandPalette />
      <input aria-label="A text field" />
      <Where />
    </MemoryRouter>
  );
  return user;
};

describe('command palette and keyboard shortcuts', () => {
  beforeEach(() => {
    role = 'seeker';
    logout.mockClear();
    localStorage.clear();
  });

  it('opens with Ctrl+K, lists the pages for the role, and closes with Escape', async () => {
    const user = setup();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.keyboard('{Control>}k{/Control}');
    const dialog = screen.getByRole('dialog', { name: /command palette/i });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /search pages and actions/i })).toHaveFocus();
    expect(screen.getByRole('option', { name: /resumes/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /candidates/i })).not.toBeInTheDocument(); // a recruiter page
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('also opens with Cmd+K', async () => {
    const user = setup();
    await user.keyboard('{Meta>}k{/Meta}');
    expect(screen.getByRole('dialog', { name: /command palette/i })).toBeInTheDocument();
  });

  it('filters as you type and goes to the page on Enter', async () => {
    const user = setup();
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('mock');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('where')).toHaveTextContent('/app/interview/mock');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('moves through the list with the arrow keys and marks the active option', async () => {
    const user = setup();
    await user.keyboard('{Control>}k{/Control}');
    const box = screen.getByRole('combobox');
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(box).toHaveAttribute('aria-activedescendant', options[0].id);
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}{ArrowUp}'); // wraps to the last
    const all = screen.getAllByRole('option');
    expect(all[all.length - 1]).toHaveAttribute('aria-selected', 'true');
  });

  it('says so when nothing matches', async () => {
    const user = setup();
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('zzzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText(/nothing matches/i)).toBeInTheDocument();
  });

  it('runs an action: switch theme and log out', async () => {
    const user = setup();
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('log out{Enter}');
    expect(logout).toHaveBeenCalledTimes(1);
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('theme{Enter}');
    expect(localStorage.getItem('theme')).toBe('light'); // system -> light
  });

  it('? shows the shortcut list, but not while typing in a field', async () => {
    const user = setup();
    await user.click(screen.getByRole('textbox', { name: 'A text field' }));
    await user.keyboard('?');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(document.body);
    await user.keyboard('?');
    const dialog = screen.getByRole('dialog', { name: /keyboard shortcuts/i });
    expect(dialog).toHaveTextContent(/ctrl/i);
    expect(dialog).toHaveTextContent(/g then 1/i);
  });

  it('g then a number jumps to that item of the sidebar', async () => {
    const user = setup();
    await user.keyboard('g2');
    expect(screen.getByTestId('where')).toHaveTextContent('/app/resumes');
    await user.keyboard('g1');
    expect(screen.getByTestId('where')).toHaveTextContent('/app/dashboard');
  });

  it('g in a text field is just a letter', async () => {
    const user = setup();
    await user.click(screen.getByRole('textbox', { name: 'A text field' }));
    await user.keyboard('g2');
    expect(screen.getByTestId('where')).toHaveTextContent('/app/dashboard');
  });

  it('recruiters see the recruiter pages', async () => {
    role = 'recruiter';
    const user = setup();
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.getByRole('option', { name: /candidates/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /skill gap/i })).not.toBeInTheDocument();
  });
});
