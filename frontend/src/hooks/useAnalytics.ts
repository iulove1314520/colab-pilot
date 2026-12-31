import { queryOptions, useQuery } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { AnalyticsGroupBy, AnalyticsMetric, Gpu } from '@/types/api'
import type { QueryOverrides } from './types'

export interface AnalyticsQueryParams {
  group_by: AnalyticsGroupBy
  from?: string
  to?: string
  limit?: number
  offset?: number
  metric?: AnalyticsMetric
  timezone?: string
  gpu?: Gpu
}

export function analyticsQueryOptions(params: AnalyticsQueryParams) {
  return queryOptions({
    queryKey: queryKeys.analytics(params.group_by, params.from, params.to, {
      limit: params.limit,
      offset: params.offset,
      metric: params.metric,
      timezone: params.timezone,
      gpu: params.gpu,
    }),
    queryFn: () => api.getAnalytics(params),
  })
}

export function useAnalytics(params: AnalyticsQueryParams, options?: QueryOverrides) {
  return useQuery({
    ...analyticsQueryOptions(params),
    ...options,
  })
}
