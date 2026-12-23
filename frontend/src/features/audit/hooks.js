import { useInfiniteQuery } from '@tanstack/react-query';
import { flattenPages } from '../../shared/hooks/usePagination';
import { useOrg } from '../organizations/OrgContext';
import { auditApi } from './api';

export function useAuditLog(/** @type {string} */ action) {
  const { activeOrgId } = useOrg();
  const query = useInfiniteQuery({
    queryKey: ['org', activeOrgId, 'audit-log', action],
    queryFn: ({ pageParam }) => auditApi.list({ cursor: pageParam, action }),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  return flattenPages(query);
}
