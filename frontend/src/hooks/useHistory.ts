import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { HistoryQueryParams } from '@/types/api'
import type { QueryOverrides } from './types'

export type { HistoryQueryParams }

export function historyQueryOptions(params: HistoryQueryParams) {
  return queryOptions({
    queryKey: queryKeys.history({ ...params }),
    queryFn: () => api.getHistory(params),
    placeholderData: keepPreviousData,
  })
}

export function useHistory(params: HistoryQueryParams, options?: QueryOverrides) {
  return useQuery({
    ...historyQueryOptions(params),
    ...options,
  })
}
