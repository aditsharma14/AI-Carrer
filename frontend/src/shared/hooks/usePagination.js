// Thin convenience over React Query's useInfiniteQuery: every cursor-paginated
// list page (resumes, candidates, jobs) needs the same three things — a flat
// items array, hasMore, and a loadMore callback — so that flattening logic
// lives here once instead of being copy-pasted into every feature's hooks.js.
export function flattenPages(/** @type {any} */ infiniteQueryResult) {
  const {
    data,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    isLoading,
    isError,
    error,
    refetch,
  } = infiniteQueryResult;
  const items = data?.pages.flatMap((/** @type {any} */ page) => page.items) ?? [];
  // isLoading / isError / refetch were missing, so every list page that read them showed "nothing here yet" instead of a skeleton while
  // loading and instead of an error when the request failed (found by src/test/screens.test.jsx).
  return {
    items,
    hasMore: !!hasNextPage,
    loadMore: fetchNextPage,
    isLoadingMore: isFetchingNextPage,
    isLoading,
    isError,
    error,
    refetch,
  };
}
