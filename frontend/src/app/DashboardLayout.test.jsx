import { useEffect, useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom';
import { DashboardLayout } from './DashboardLayout';

// The shell's own chrome is not under test; it needs auth and org context that this test does not build.
vi.mock('../shared/components/Sidebar', () => ({ Sidebar: () => null }));
vi.mock('../shared/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('../features/palette/CommandPalette', () => ({ CommandPalette: () => null }));

/** @type {any} */
let mounts;
function Chat() {
  const [text, setText] = useState('');
  const [sent, setSent] = useState(/** @type {any[]} */ ([]));
  useEffect(() => {
    mounts += 1;
  }, []);
  return (
    <div>
      <h1>Chat</h1>
      <label htmlFor="msg">Message</label>
      <input id="msg" value={text} onChange={(e) => setText(e.target.value)} />
      <button
        type="button"
        onClick={() => {
          setSent((s) => [...s, text]);
          setText('');
        }}
      >
        Send
      </button>
      <ul aria-label="sent">
        {sent.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    </div>
  );
}

const renderApp = () =>
  render(
    <MemoryRouter initialEntries={['/app/home']}>
      <Routes>
        <Route path="/app" element={<DashboardLayout />}>
          <Route path="home" element={<Link to="/app/chat">Go to chat</Link>} />
          <Route path="chat" element={<Chat />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );

// TD-49: the layout keyed its content by pathname inside AnimatePresence mode="wait", so a link click showed the new page inside the leaving
// wrapper and, when the animation ended, mounted a second copy and dropped the first with its state. What a person had typed, and what
// they had already sent, vanished. A page change must mount the new page once and keep it.
describe('DashboardLayout page change (TD-49)', () => {
  beforeEach(() => {
    mounts = 0;
  });

  it('keeps what is typed and what is sent while the page transition runs, and mounts the page once', async () => {
    renderApp();
    await userEvent.click(screen.getByRole('link', { name: 'Go to chat' }));
    // act at once, during the transition
    await userEvent.type(await screen.findByLabelText('Message'), 'Save my goal: X');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await userEvent.type(screen.getByLabelText('Message'), 'second');
    // let any transition finish, then look again
    await new Promise((r) => setTimeout(r, 1200));
    await waitFor(() => expect(screen.getByLabelText('Message')).toHaveValue('second'));
    expect(screen.getByRole('list', { name: 'sent' })).toHaveTextContent('Save my goal: X');
    expect(mounts).toBe(1);
  });

  it('still shows the page that was navigated to, and only that page', async () => {
    renderApp();
    await userEvent.click(screen.getByRole('link', { name: 'Go to chat' }));
    expect(await screen.findByRole('heading', { name: 'Chat' })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Go to chat' })).not.toBeInTheDocument()
    );
  });
});

// P2-05: the floating Feedback button (fixed, bottom right, about 40px tall) sat on top of the last row of every page, which at 360px was the
// Publish button of the job form. The page ends with space for it, so the last thing on a page can always be scrolled clear of the button.
describe('DashboardLayout bottom space (P2-05)', () => {
  it('leaves room under the page for the Feedback button, at every width', () => {
    renderApp();
    const main = screen.getByRole('main');
    expect(main.className).toMatch(/(^|\s)pb-20(\s|$)/);
    expect(main.className).toMatch(/md:pb-20/);
  });
});

// Keyboard and screen-reader users reach the page without tabbing through the whole sidebar and navbar first (WCAG 2.4.1), and moving
// to a new page puts focus at its start so a screen reader announces it.
describe('DashboardLayout landmarks', () => {
  it('has a skip link that is the first thing Tab reaches, and it points at the main region', async () => {
    renderApp();
    await userEvent.tab();
    const skip = screen.getByRole('link', { name: /skip to main content/i });
    expect(skip).toHaveFocus();
    const main = screen.getByRole('main');
    expect(skip.getAttribute('href')).toBe(`#${main.id}`);
    expect(main.id).not.toBe('');
  });

  it('moves focus to the main region after the person follows a link to another page', async () => {
    renderApp();
    await userEvent.click(screen.getByRole('link', { name: 'Go to chat' }));
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
  });
});
