import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { m as motion, useAnimationControls } from 'framer-motion';
import { Sidebar } from '../shared/components/Sidebar';
import { Navbar } from '../shared/components/Navbar';
import { FeedbackWidget } from '../features/feedback/FeedbackWidget';

// The shell: Sidebar + Navbar + a scrollable content area. Pages compose
// themselves inside <Outlet/> as widgets/sections — the shell never knows
// what page it's hosting.
export function DashboardLayout() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();
  const fade = useAnimationControls();

  // A short fade-in on every page change. The wrapper is NOT keyed by the path and there is no exit animation: a key (with
  // AnimatePresence mode="wait") showed the new page inside the leaving wrapper and then mounted a second copy when the animation
  // ended, dropping the first copy's state, so text typed or a conversation started in that window was lost (TD-49). Here the new page
  // mounts once, stays mounted, and only its opacity is animated.
  useEffect(() => {
    fade.start({ opacity: [0, 1], y: [6, 0], transition: { duration: 0.15, ease: 'easeOut' } });
  }, [location.pathname, fade]);

  return (
    <div className="flex h-screen bg-canvas">
      <Sidebar mobileOpen={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Navbar onMenuClick={() => setMobileNavOpen(true)} />
        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <motion.div animate={fade}>
            <Outlet />
          </motion.div>
        </main>
      </div>
      <FeedbackWidget />
    </div>
  );
}
