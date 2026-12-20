import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeToggle } from './ThemeToggle';
import { STORAGE_KEY } from './theme';

describe('ThemeToggle', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('starts on the system setting and says what a click does', () => {
    render(<ThemeToggle />);
    expect(
      screen.getByRole('button', { name: /theme: system.*switch to light/i })
    ).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe('light'); // jsdom has no dark preference
  });

  it('cycles light, dark, system, applies each to the page and remembers the choice', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);
    await user.click(screen.getByRole('button'));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('light');
    await user.click(screen.getByRole('button', { name: /theme: light.*switch to dark/i }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('dark');
    await user.click(screen.getByRole('button', { name: /theme: dark.*switch to system/i }));
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('opens on the remembered choice', () => {
    localStorage.setItem(STORAGE_KEY, 'dark');
    render(<ThemeToggle />);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: /theme: dark/i })).toBeInTheDocument();
  });
});
