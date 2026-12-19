import { ChevronDown } from 'lucide-react';
import { cn } from '../lib/cn';

// One generic filter dropdown reused for every filter across recruiter/seeker
// pages (status, role, score range, etc.) instead of a bespoke select per page.
/**
 * @param {{ id?: any; label?: any; ariaLabel?: any; value: string | string | undefined; onChange: (...event: any[]) => void | (v: any) => void; options: { value: string; label: string; }[]; className?: string }} props
 */
export function FilterSelect({ id, label, ariaLabel, value, onChange, options, className }) {
  return (
    <div className={cn('relative inline-flex items-center', className)}>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel || (!id && label ? label : undefined)}
        className="h-9 appearance-none rounded-lg border border-slate-300 bg-white pl-3 pr-8 text-sm
                   text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
      >
        {label && <option value="">{label}</option>}
        {options.map(
          (
            /** @type {{ value: import("react").Key | readonly string[] | null | undefined; label: string | number | bigint | boolean | import("react").ReactElement<unknown, string | import("react").JSXElementConstructor<any>> | Iterable<import("react").ReactNode> | import("react").ReactPortal | Promise<string | number | bigint | boolean | import("react").ReactPortal | import("react").ReactElement<unknown, string | import("react").JSXElementConstructor<any>> | Iterable<import("react").ReactNode> | null | undefined> | null | undefined; }} */ opt
          ) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          )
        )}
      </select>
      <ChevronDown size={14} className="absolute right-2.5 text-slate-400 pointer-events-none" />
    </div>
  );
}
