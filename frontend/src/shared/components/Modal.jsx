import { useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../lib/cn';

// Built on Radix Dialog (ADR 0029). The hand-written modal this replaces trapped Tab and closed on Escape, but did not hide the page
// behind it from screen readers, did not lock scrolling, and restored focus by hand; Radix does all of those and is tested for them.
// The props are unchanged: open, onClose, title, children, className.
/**
 * @param {{ open: boolean; onClose: () => void; title: any; children: import('react').ReactNode; className?: string; returnFocusTo?: HTMLElement | null }} props
 */
export function Modal(
  /** @type {any} */ { open, onClose, title, children, className, returnFocusTo: returnTo }
) {
  // Radix returns focus to its own <Dialog.Trigger>; this modal is opened by app state, so it remembers what had focus instead.
  const returnFocusTo = useRef(/** @type {any} */ (null));
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-900/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <Dialog.Content
            aria-label={title}
            aria-modal="true"
            aria-describedby={undefined}
            onOpenAutoFocus={() => {
              returnFocusTo.current = document.activeElement;
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              (returnTo ?? returnFocusTo.current)?.focus?.(); // a caller whose opener is gone (a menu item) names the element to return to
            }}
            className={cn(
              'pointer-events-auto relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-md',
              className
            )}
          >
            <div className="mb-4 flex items-center justify-between">
              {title ? (
                <Dialog.Title className="text-lg font-semibold text-slate-900">
                  {title}
                </Dialog.Title>
              ) : (
                <Dialog.Title className="sr-only">Dialog</Dialog.Title>
              )}
              <Dialog.Close
                aria-label="Close"
                className="ml-auto rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X size={18} />
              </Dialog.Close>
            </div>
            {children}
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
