import { cloneElement, useId, useState } from 'react';

// A short label for an icon-only control (ADR 0029). It appears on hover and on keyboard focus, closes on Escape, and is linked to the
// control with aria-describedby. The control still needs its own accessible name (aria-label): a tooltip is not a name.
// Plain React: the library this used was about 2 kB of the bundle for one button (ADR 0048). The control's own handlers still run.
/**
 * @param {{ label: string; children: import('react').ReactElement<any>; side?: 'top' | 'bottom' }} props
 */
export function Tooltip(/** @type {any} */ { label, children, side = 'bottom' }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const own = children.props;
  /** @param {string} name @param {boolean | null} next */
  const wrap = (name, next) => (/** @type {any} */ event) => {
    own[name]?.(event);
    if (next !== null) setOpen(next);
  };
  const control = cloneElement(children, {
    'aria-describedby': open ? id : own['aria-describedby'],
    onMouseEnter: wrap('onMouseEnter', true),
    onMouseLeave: wrap('onMouseLeave', false),
    onFocus: wrap('onFocus', true),
    onBlur: wrap('onBlur', false),
    onKeyDown: (/** @type {any} */ event) => {
      own.onKeyDown?.(event);
      if (event.key === 'Escape') setOpen(false);
    },
  });
  return (
    <span className="relative inline-flex">
      {control}
      {open && (
        <span
          role="tooltip"
          id={id}
          className={`pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white shadow-md ${side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}
        >
          {label}
        </span>
      )}
    </span>
  );
}
