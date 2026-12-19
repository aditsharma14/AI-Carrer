import { Skeleton } from './Skeleton';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';

// columns: [{ key, header, render(row) }]
// One table implementation for every dense list in the app (candidates, jobs,
// resumes, team members) — pages only ever define columns + data, never markup.
/**
 * @param {{ columns: Function; data: any; rowKey?: (r: { _id: any; id: any; }) => any; isLoading?: boolean; error?: boolean | Error; onRetry?: (options?: RefetchOptions) => Promise<QueryObserverResult<any, Error>> | Mock<Procedure>; empty?: JSX.Element }} props
 */
export function DataTable({
  columns,
  data,
  rowKey = (/** @type {{ _id: any; id: any; }} */ row) => row._id || row.id,
  isLoading,
  error,
  onRetry,
  empty,
}) {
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
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            {columns.map(
              (
                /** @type {{ key: import("react").Key | null | undefined; header: string | number | bigint | boolean | import("react").ReactElement<unknown, string | import("react").JSXElementConstructor<any>> | Iterable<import("react").ReactNode> | import("react").ReactPortal | Promise<string | number | bigint | boolean | import("react").ReactPortal | import("react").ReactElement<unknown, string | import("react").JSXElementConstructor<any>> | Iterable<import("react").ReactNode> | null | undefined> | null | undefined; }} */ col
              ) => (
                <th key={col.key} className="px-4 py-2.5 whitespace-nowrap">
                  {col.header}
                </th>
              )
            )}
          </tr>
        </thead>
        <tbody>
          {data.map((/** @type {any} */ row) => (
            <tr
              key={rowKey(row)}
              className="border-b border-slate-100 last:border-0 hover:bg-slate-50"
            >
              {columns.map(
                (
                  /** @type {{ key: import("react").Key | null | undefined; render: (arg0: any) => string | number | bigint | boolean | import("react").ReactElement<unknown, string | import("react").JSXElementConstructor<any>> | Iterable<import("react").ReactNode> | import("react").ReactPortal | Promise<string | number | bigint | boolean | import("react").ReactPortal | import("react").ReactElement<unknown, string | import("react").JSXElementConstructor<any>> | Iterable<import("react").ReactNode> | null | undefined> | null | undefined; }} */ col
                ) => (
                  <td key={col.key} className="px-4 py-3 text-slate-700 whitespace-nowrap">
                    {col.render(row)}
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
