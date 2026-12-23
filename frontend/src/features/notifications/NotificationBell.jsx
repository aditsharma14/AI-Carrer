import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { Menu, MenuItem, MenuLabel } from '../../shared/components/Menu';
import { cn } from '../../shared/lib/cn';
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount } from './hooks';

// The bell in the top bar (ADR 0039): the unread count, the person's own notifications, mark one or all read.
export function NotificationBell() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data: unread } = useUnreadCount();
  const { data, isLoading } = useNotifications(open);
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const count = unread?.count ?? 0;
  const items = data?.items ?? [];

  return (
    <Menu
      align="end"
      className="w-80"
      onOpenChange={setOpen}
      trigger={
        <button
          type="button"
          aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
          className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100"
        >
          <Bell size={18} strokeWidth={1.75} aria-hidden="true" />
          {count > 0 && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white"
            >
              {count > 9 ? '9+' : count}
            </span>
          )}
        </button>
      }
    >
      <MenuLabel>
        <span className="text-sm font-medium text-slate-900">Notifications</span>
      </MenuLabel>
      {isLoading && <p className="px-3 py-3 text-sm text-slate-500">Loading…</p>}
      {!isLoading && items.length === 0 && (
        <p className="px-3 py-3 text-sm text-slate-500">Nothing new</p>
      )}
      {items.map((/** @type {any} */ n) => (
        <MenuItem
          key={n.id}
          onSelect={() => {
            if (!n.read) markRead.mutate(n.id);
            if (n.link) navigate(n.link);
          }}
        >
          <span className="flex flex-col">
            <span
              className={cn('text-sm', n.read ? 'text-slate-600' : 'font-medium text-slate-900')}
            >
              {n.message}
            </span>
            <span className="text-xs text-slate-400">
              {new Date(n.createdAt).toLocaleDateString()}
            </span>
          </span>
        </MenuItem>
      ))}
      {count > 0 && (
        <MenuItem onSelect={() => markAll.mutate(undefined)}>Mark all as read</MenuItem>
      )}
    </Menu>
  );
}
