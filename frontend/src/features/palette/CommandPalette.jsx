import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { LogOut, Moon, Search } from 'lucide-react';
import { useOrg } from '../organizations/OrgContext';
import { useAuth } from '../auth/AuthContext';
import { NAV_BY_ROLE } from '../dashboard/navConfig';
import { nextPreference } from '../../shared/theme/theme';
import { useThemePreference } from '../../shared/theme/useTheme';
import { Modal } from '../../shared/components/Modal';

// Keyboard access to the whole signed-in app (Phase 5d): Ctrl/Cmd+K opens a palette that jumps to any page of the person's sidebar or runs
// an action; "?" lists the shortcuts; "g" then 1 to 9 jumps to that item of the sidebar. None of the single-key shortcuts fires while the
// person is typing in a field.
export const OPEN_PALETTE_EVENT = 'open-command-palette';
const isTyping = (/** @type {any} */ el) =>
  !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export function CommandPalette() {
  const { role } = useOrg();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [preference, setPreference] = useThemePreference();
  const [open, setOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const pendingG = useRef(/** @type {any} */ (null));
  const pages = useMemo(
    () => /** @type {any[]} */ (/** @type {any} */ (NAV_BY_ROLE)[role] || []),
    [role]
  );

  useEffect(() => {
    /** @param {KeyboardEvent} event */
    function onKey(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((value) => !value);
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (event.key === '?') {
        setHelpOpen(true);
        return;
      }
      if (pendingG.current && /^[1-9]$/.test(event.key)) {
        clearTimeout(pendingG.current);
        pendingG.current = null;
        const page = pages[Number(event.key) - 1];
        if (page) navigate(page.to);
        return;
      }
      if (event.key === 'g') {
        clearTimeout(pendingG.current);
        pendingG.current = setTimeout(() => {
          pendingG.current = null;
        }, 1500);
      }
    }
    const openFromButton = () => setOpen(true);
    document.addEventListener('keydown', onKey);
    document.addEventListener(OPEN_PALETTE_EVENT, openFromButton);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener(OPEN_PALETTE_EVENT, openFromButton);
    };
  }, [navigate, pages]);

  const items = useMemo(
    () => [
      ...pages.map((page) => ({
        id: page.to,
        label: page.label,
        icon: page.icon,
        run: () => navigate(page.to),
      })),
      {
        id: 'action-theme',
        label: `Switch theme (now ${preference})`,
        icon: Moon,
        run: () => setPreference(nextPreference(preference)),
      },
      { id: 'action-logout', label: 'Log out', icon: LogOut, run: () => logout() },
    ],
    [pages, preference, setPreference, navigate, logout]
  );

  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <Palette open={open} onClose={close} items={items} />
      <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title="Keyboard shortcuts">
        <dl className="space-y-2 text-sm text-slate-700">
          <Shortcut keys="Ctrl K  or  Cmd K" what="Search pages and actions" />
          <Shortcut keys="?" what="Show this list" />
          <Shortcut keys="g then 1 to 9" what="Go to that item of the sidebar" />
          <Shortcut keys="Esc" what="Close a dialog or menu" />
        </dl>
      </Modal>
    </>
  );
}

function Shortcut(/** @type {any} */ { keys, what }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt>{what}</dt>
      <dd className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">{keys}</dd>
    </div>
  );
}

function Palette(/** @type {any} */ { open, onClose, items }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const shown = items.filter((/** @type {any} */ item) =>
    item.label.toLowerCase().includes(query.trim().toLowerCase())
  );
  const activeIndex = Math.min(active, Math.max(shown.length - 1, 0));
  const optionId = (/** @type {number} */ index) => `${listId}-option-${index}`;

  function choose(/** @type {any} */ item) {
    onClose();
    item.run();
  }

  /** @param {import('react').KeyboardEvent} event */
  function onKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!shown.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((activeIndex + step + shown.length) % shown.length);
    } else if (event.key === 'Enter' && shown[activeIndex]) {
      event.preventDefault();
      choose(shown[activeIndex]);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setQuery('');
          setActive(0);
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-900/40" />
        <Dialog.Content
          aria-label="Command palette"
          aria-describedby={undefined}
          className="fixed left-1/2 top-24 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-md"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-slate-200 px-4">
            <Search size={16} className="text-slate-400" aria-hidden="true" />
            <input
              role="combobox"
              aria-label="Search pages and actions"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={shown.length ? optionId(activeIndex) : undefined}
              aria-autocomplete="list"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="Search pages and actions"
              className="h-12 w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-500"
            />
          </div>
          <ul
            id={listId}
            role="listbox"
            aria-label="Results"
            className="max-h-72 overflow-y-auto p-1"
          >
            {shown.map((/** @type {any} */ item, /** @type {any} */ index) => {
              const Icon = item.icon;
              return (
                <li
                  key={item.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === activeIndex}
                  // mousedown, not click: the search box keeps focus (the usual combobox pattern); the keyboard goes through the box.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(item);
                  }}
                  onMouseMove={() => setActive(index)}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-700 aria-selected:bg-indigo-50 aria-selected:text-indigo-700"
                >
                  <Icon size={16} aria-hidden="true" />
                  {item.label}
                </li>
              );
            })}
          </ul>
          {!shown.length && (
            <p className="px-4 py-6 text-center text-sm text-slate-500">
              Nothing matches “{query}”.
            </p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
