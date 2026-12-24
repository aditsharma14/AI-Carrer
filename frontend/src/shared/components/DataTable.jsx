/* eslint-disable jsx-a11y/no-interactive-element-to-noninteractive-role -- the phone layout makes a cell display:flex, which drops its implicit role; the explicit one keeps it a table for a screen reader (P2-12) */
import { Skeleton } from './Skeleton';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';

// columns: [{ key, header, render(row) }]
// One table implementation for every dense list in the app (candidates, jobs,
// resumes, team members) — pages only ever define columns + data, never markup.
/**
 * @param {{ columns: any; data: any; rowKey?: any; isLoading?: boolean; error?: any; onRetry?: any; empty?: any }} props
 */
export function DataTable(
  /** @type {any} */ {
    columns,
    data,
    rowKey = (/** @type {{ _id: any; id: any; }} */ row) => row._id || row.id,
    isLoading,
    error,
    onRetry,
    empty,
  }
) {
  if (error) return <ErrorState onRetry={onRetry} />;

  if (isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-11 w-full" />
        ))}
      </div>
    );
  }

  if (!data || data.length === 0) {
    return empty || <EmptyState title="Nothing here yet" />;
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      {/* Under 640px the table is drawn as one card per row (every cell on its own line, with its column name in front of it), so nothing
          sits in a column off the edge of the screen (P2-12). The roles keep it a table for a screen reader whatever the CSS makes of it. */}
      <table role="table" className="w-full text-sm max-sm:block">
        {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- display:block on the phone layout drops the implicit role in some browsers */}
        <thead role="rowgroup" className="max-sm:sr-only">
          <tr
            role="row"
            className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500"
          >
            {
              /** @type {any} */ (columns).map((/** @type {any} */ col) => (
                <th key={col.key} role="columnheader" className="px-4 py-2.5 whitespace-nowrap">
                  {col.header}
                </th>
              ))
            }
          </tr>
        </thead>
        {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- same reason as thead */}
        <tbody role="rowgroup" className="max-sm:block">
          {data.map((/** @type {any} */ row) => (
            <tr
              key={rowKey(row)}
              role="row"
              className="border-b border-slate-100 last:border-0 hover:bg-slate-50 max-sm:block max-sm:px-1 max-sm:py-2"
            >
              {
                /** @type {any} */ (columns).map((/** @type {any} */ col) => (
                  <td
                    key={col.key}
                    role="cell"
                    data-label={col.header}
                    className="px-4 py-3 text-slate-700 whitespace-nowrap max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-3 max-sm:whitespace-normal max-sm:break-words max-sm:py-1.5 max-sm:before:text-xs max-sm:before:font-medium max-sm:before:text-slate-500 max-sm:before:content-[attr(data-label)]"
                  >
                    {col.render(row)}
                  </td>
                ))
              }
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
