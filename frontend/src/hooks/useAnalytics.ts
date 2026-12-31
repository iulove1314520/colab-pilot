import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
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

export interface AnalyticsQueryOptions extends QueryOverrides {
  keepPreviousData?: boolean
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
    placeholderData: keepPreviousData,
  })
}

export function useAnalytics(params: AnalyticsQueryParams, options?: AnalyticsQueryOptions) {
  const { keepPreviousData: shouldKeepPreviousData, ...queryOverrides } = options ?? {}
  return useQuery({
    ...analyticsQueryOptions(params),
    ...(shouldKeepPreviousData === false ? { placeholderData: undefined } : {}),
    ...queryOverrides,
  })
}
