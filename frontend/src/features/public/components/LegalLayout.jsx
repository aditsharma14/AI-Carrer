import { PublicHeader } from './PublicHeader';
import { PublicFooter } from './PublicFooter';

// Shared frame for the legal pages: the public header and footer around a readable column.
/**
 * @param {{ title: any; updated: any; children: import('react').ReactNode }} props
 */
export function LegalLayout(/** @type {any} */ { title, updated, children }) {
  return (
    <div className="bg-canvas">
      <PublicHeader />
      <main className="mx-auto max-w-2xl px-6 pt-20 pb-16">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-500">Last updated {updated}</p>
        <div className="mt-8 space-y-8 leading-relaxed text-slate-700">{children}</div>
      </main>
      <PublicFooter />
    </div>
  );
}

/**
 * @param {{ title: any; children: import('react').ReactNode }} props
 */
export function LegalSection(/** @type {any} */ { title, children }) {
  return (
    <section>
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      <div className="mt-2 space-y-3">{children}</div>
    </section>
  );
}
