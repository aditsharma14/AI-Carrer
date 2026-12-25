import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { cn } from '../lib/cn';

// The app's menu (ADR 0029): Radix DropdownMenu with the app's look. Gives what the hand-written dropdowns lacked: aria-expanded and
// aria-haspopup on the button, arrow-key movement, type-ahead, Escape to close, focus returned to the button, and a click outside.
//   <Menu trigger={<button>..</button>} align="end"> <MenuItem onSelect={..}>Log out</MenuItem> </Menu>
/**
 * @param {{ trigger: import('react').ReactElement; children: import('react').ReactNode; align?: 'start' | 'center' | 'end'; className?: string; onOpenChange?: (open: boolean) => void }} props
 */
export function Menu(
  /** @type {any} */ { trigger, children, align = 'start', className, onOpenChange }
) {
  return (
    <DropdownMenu.Root onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={4}
          className={cn(
            'z-50 min-w-48 rounded-xl border border-slate-200 bg-white p-1 shadow-md',
            className
          )}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * @param {{ onSelect?: (event: Event) => void; tone?: 'default' | 'danger' | 'current'; children: import('react').ReactNode; className?: string }} props
 */
export function MenuItem(/** @type {any} */ { onSelect, tone = 'default', children, className }) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-sm outline-none data-[highlighted]:bg-slate-100',
        tone === 'danger' && 'text-rose-600 data-[highlighted]:bg-rose-50',
        tone === 'current' && 'font-medium text-indigo-700',
        className
      )}
    >
      {children}
    </DropdownMenu.Item>
  );
}

export function MenuLabel(/** @type {any} */ { children }) {
  return (
    <DropdownMenu.Label className="border-b border-slate-100 px-3 py-2">
      {children}
    </DropdownMenu.Label>
  );
}
