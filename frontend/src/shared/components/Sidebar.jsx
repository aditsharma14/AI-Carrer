import { useRef } from 'react';
import { NavLink } from 'react-router-dom';
import { Sparkles, X } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { cn } from '../lib/cn';
import { useOrg } from '../../features/organizations/OrgContext';
import { NAV_BY_ROLE } from '../../features/dashboard/navConfig';

/**
 * @param {{ items: any; onNavigate?: (...args: any[]) => any }} props
 */
function SidebarNav(/** @type {any} */ { items, onNavigate }) {
  return (
    <nav className="flex-1 space-y-0.5">
      {items.map((/** @type {any} */ { to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
              isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'
            )
          }
        >
          <Icon size={17} strokeWidth={1.75} />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

// Desktop: static column. Mobile: an off-canvas drawer (a Radix dialog: named, Escape closes, focus stays inside and returns to the
// menu button) driven by DashboardLayout's mobileNavOpen state, since Navbar (which has the hamburger) and Sidebar are siblings.
/**
 * @param {{ mobileOpen?: boolean; onClose: () => void }} props
 */
export function Sidebar(/** @type {any} */ { mobileOpen = false, onClose }) {
  const returnFocusTo = useRef(/** @type {Element | null} */ (null));
  const { role } = useOrg();
  const items = /** @type {any} */ (NAV_BY_ROLE)[role] || [];

  return (
    <>
      <aside className="hidden h-screen w-60 flex-col border-r border-slate-200 bg-white px-3 py-4 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white">
            <Sparkles size={16} />
          </div>
          <span className="text-sm font-semibold text-slate-900">CareerCoach AI</span>
        </div>
        <SidebarNav items={items} />
      </aside>

      <Dialog.Root open={mobileOpen} onOpenChange={(next) => !next && onClose()}>
        <Dialog.Portal>
          <Dialog.Overlay className="drawer-overlay fixed inset-0 z-30 bg-slate-900/40 md:hidden" />
          <Dialog.Content
            aria-label="Navigation menu"
            aria-describedby={undefined}
            onOpenAutoFocus={() => {
              returnFocusTo.current = document.activeElement;
            }}
            onCloseAutoFocus={(event) => {
              // There is no Dialog.Trigger (the menu button is in the navbar), so Radix has nothing to return focus to.
              event.preventDefault();
              /** @type {any} */ (returnFocusTo.current)?.focus?.();
            }}
            className="drawer-panel fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-white px-3 py-4 shadow-xl outline-none md:hidden"
          >
            <Dialog.Title className="sr-only">Navigation menu</Dialog.Title>
            <div className="mb-6 flex items-center justify-between px-2">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white">
                  <Sparkles size={16} aria-hidden="true" />
                </div>
                <span className="text-sm font-semibold text-slate-900">CareerCoach AI</span>
              </div>
              <Dialog.Close
                aria-label="Close menu"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} aria-hidden="true" />
              </Dialog.Close>
            </div>
            <SidebarNav items={items} onNavigate={onClose} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
