import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { m as motion, useAnimationControls } from 'framer-motion';
import { Sidebar } from '../shared/components/Sidebar';
import { Navbar } from '../shared/components/Navbar';
import { FeedbackWidget } from '../features/feedback/FeedbackWidget';
import { CommandPalette } from '../features/palette/CommandPalette';

// The shell: Sidebar + Navbar + a scrollable content area. Pages compose
// themselves inside <Outlet/> as widgets/sections — the shell never knows
// what page it's hosting.
export function DashboardLayout() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();
  const fade = useAnimationControls();
  const mainRef = useRef(/** @type {any} */ (null));
  const firstRender = useRef(true);

  // A short fade-in on every page change. The wrapper is NOT keyed by the path and there is no exit animation: a key (with
  // AnimatePresence mode="wait") showed the new page inside the leaving wrapper and then mounted a second copy when the animation
  // ended, dropping the first copy's state, so text typed or a conversation started in that window was lost (TD-49). Here the new page
  // mounts once, stays mounted, and only its opacity is animated.
  useEffect(() => {
    fade.start({ opacity: [0, 1], y: [6, 0], transition: { duration: 0.15, ease: 'easeOut' } });
  }, [location.pathname, fade]);

  // After a page change, focus moves to the start of the new page (not on the first load, where the browser's own focus is right), so a
  // screen reader announces it and the next Tab starts inside it.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <div className="flex h-screen bg-canvas">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>
      <Sidebar mobileOpen={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Navbar onMenuClick={() => setMobileNavOpen(true)} />
        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className="flex-1 overflow-y-auto p-4 pb-20 outline-none md:p-6 md:pb-20"
        >
          <motion.div animate={fade}>
            <Outlet />
          </motion.div>
        </main>
      </div>
      <FeedbackWidget />
      <CommandPalette />
    </div>
  );
}
