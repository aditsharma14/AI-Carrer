import * as TooltipPrimitive from '@radix-ui/react-tooltip';

// A short label for an icon-only control (ADR 0029). It appears on hover and on keyboard focus, closes on Escape, and is linked to the
// control with aria-describedby by Radix. The control still needs its own accessible name (aria-label): a tooltip is not a name.
/**
 * @param {{ label: string; children: import('react').ReactElement; side?: 'top' | 'right' | 'bottom' | 'left' }} props
 */
export function Tooltip(/** @type {any} */ { label, children, side = 'bottom' }) {
  return (
    <TooltipPrimitive.Provider delayDuration={300}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={6}
            className="z-50 rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white shadow-md"
          >
            {label}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
