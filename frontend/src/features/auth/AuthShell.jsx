import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';

// The centred card the sign-in pages share (the same layout as LoginPage): no navigation, nothing else to look at.
// `headingRef` lets a page move keyboard focus to its heading when the content changes.
/**
 * @param {{ title: string; subtitle?: any; children: import('react').ReactNode; footer?: import('react').ReactNode; headingRef?: any }} props
 */
export function AuthShell(/** @type {any} */ { title, subtitle, children, footer, headingRef }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <main className="w-full max-w-sm">
        <Link to="/" className="mb-8 flex items-center justify-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Sparkles size={17} />
          </div>
          <span className="text-base font-semibold text-slate-900">CareerCoach AI</span>
        </Link>

        <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-semibold text-slate-900 outline-none"
          >
            {title}
          </h1>
          {subtitle && <p className="mb-6 mt-1 text-sm text-slate-500">{subtitle}</p>}
          {children}
        </div>

        {footer && <p className="mt-6 text-center text-sm text-slate-500">{footer}</p>}
      </main>
    </div>
  );
}
