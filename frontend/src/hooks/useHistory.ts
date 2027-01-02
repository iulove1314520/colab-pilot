import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { Gpu, TaskState } from '@/types/api'
import type { QueryOverrides } from './types'

export interface HistoryQueryParams {
  limit?: number
  offset?: number
  from?: string
  to?: string
  gpu?: Gpu
  status?: TaskState
}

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
