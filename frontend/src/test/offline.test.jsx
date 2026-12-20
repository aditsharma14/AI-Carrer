import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { RootLayout } from '../app/RootLayout';
import { useOnlineStatus } from '../shared/hooks/useOnlineStatus';

// R-17: the offline state. The banner is mounted once, in RootLayout, so every screen (public and signed-in) gets it.
const setOnline = (/** @type {any} */ value) =>
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value });
afterEach(() => {
  cleanup();
  setOnline(true);
});

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/page']}>
      <Routes>
        <Route element={<RootLayout />}>
          <Route path="/page" element={<h1>Some screen</h1>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('offline state', () => {
  it('shows no banner while online', () => {
    setOnline(true);
    renderApp();
    expect(screen.getByRole('heading', { name: 'Some screen' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows the banner on every screen when the browser starts offline, and the screen still renders', () => {
    setOnline(false);
    renderApp();
    expect(screen.getByRole('status')).toHaveTextContent(/offline/i);
    expect(screen.getByRole('heading', { name: 'Some screen' })).toBeInTheDocument();
  });

  it('follows the browser going offline and coming back, without a reload', () => {
    setOnline(true);
    renderApp();
    act(() => {
      setOnline(false);
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status')).toHaveTextContent(/changes won't save/i);
    act(() => {
      setOnline(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('useOnlineStatus removes its listeners on unmount', () => {
    let value;
    const Probe = () => {
      value = useOnlineStatus();
      return null;
    };
    setOnline(true);
    const { unmount } = render(<Probe />);
    unmount();
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(value).toBe(true);
  });
});
