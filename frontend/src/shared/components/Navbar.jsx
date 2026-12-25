import { useRef } from 'react';
import { ChevronDown, LogOut, Menu as MenuIcon, MessageSquare, Search } from 'lucide-react';
import { useAuth } from '../../features/auth/AuthContext';
import { NotificationBell } from '../../features/notifications/NotificationBell';
import { OPEN_FEEDBACK } from '../../features/feedback/FeedbackWidget';
import { useOrg } from '../../features/organizations/OrgContext';
import { ThemeToggle } from '../theme/ThemeToggle';
import { Menu, MenuItem, MenuLabel } from './Menu';
import { Tooltip } from './Tooltip';

/**
 * @param {{ onMenuClick: () => void }} props
 */
export function Navbar(/** @type {any} */ { onMenuClick }) {
  const accountButton = useRef(/** @type {HTMLButtonElement | null} */ (null));
  const { user, logout } = useAuth();
  const { orgName, memberships, activeOrgId, switchOrg } = useOrg();
  const several = /** @type {any} */ (memberships).length > 1;

  return (
    <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 md:px-6">
      <div className="flex items-center gap-1">
        <button
          onClick={onMenuClick}
          aria-label="Open menu"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 md:hidden"
        >
          <MenuIcon size={19} aria-hidden="true" />
        </button>

        {several ? (
          <Menu
            trigger={
              <button className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100">
                {orgName}
                <ChevronDown size={14} className="text-slate-400" aria-hidden="true" />
              </button>
            }
          >
            {
              /** @type {any} */ (memberships).map((/** @type {any} */ m) => (
                <MenuItem
                  key={m.orgId}
                  tone={m.orgId === activeOrgId ? 'current' : 'default'}
                  onSelect={() => /** @type {any} */ (switchOrg)(m.orgId)}
                >
                  {m.orgName}
                </MenuItem>
              ))
            }
          </Menu>
        ) : (
          <span className="px-2 text-sm font-medium text-slate-700">{orgName}</span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Tooltip label="Search pages and actions (Ctrl K)">
          <button
            type="button"
            aria-label="Search pages and actions"
            onClick={() => document.dispatchEvent(new Event('open-command-palette'))}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
          >
            <Search size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </Tooltip>
        <ThemeToggle />
        <NotificationBell />

        <Menu
          align="end"
          className="w-56"
          trigger={
            <button
              ref={accountButton}
              aria-label="Account menu"
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-xs font-semibold text-white">
                {/** @type {any} */ (user)?.name?.[0]?.toUpperCase() || '?'}
              </span>
            </button>
          }
        >
          <MenuLabel>
            <p className="truncate text-sm font-medium text-slate-900">
              {/** @type {any} */ (user)?.name}
            </p>
            <p className="truncate text-xs text-slate-500">{/** @type {any} */ (user)?.email}</p>
          </MenuLabel>
          <MenuItem
            className="sm:hidden"
            // The dialog gives focus back to what had it when it opened: the menu's own button, not the item that is about to disappear.
            onSelect={() =>
              window.dispatchEvent(
                new CustomEvent(OPEN_FEEDBACK, { detail: { returnTo: accountButton.current } })
              )
            }
          >
            <MessageSquare size={15} aria-hidden="true" />
            Send feedback
          </MenuItem>
          <MenuItem tone="danger" onSelect={() => logout()}>
            <LogOut size={15} aria-hidden="true" />
            Log out
          </MenuItem>
        </Menu>
      </div>
    </header>
  );
}
