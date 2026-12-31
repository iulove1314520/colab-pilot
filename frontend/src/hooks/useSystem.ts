import { queryOptions, useMutation, useQuery } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { Ack } from '@/types/api'
import { useWsAwareRefetchInterval } from './polling'
import type { MutationOverrides, QueryOverrides } from './types'

export const HEALTH_POLL_INTERVAL_MS = 30_000
export const DASHBOARD_POLL_INTERVAL_MS = 15_000

export function healthQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.health,
    queryFn: () => api.getHealth(),
    refetchInterval: HEALTH_POLL_INTERVAL_MS,
  })
}

export function dashboardQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.dashboard,
    queryFn: () => api.getDashboard(),
    refetchInterval: DASHBOARD_POLL_INTERVAL_MS,
  })
}

export function useHealth(options?: QueryOverrides) {
  return useQuery({
    ...healthQueryOptions(),
    ...options,
  })
}

export function useDashboard(options?: QueryOverrides) {
  const refetchInterval = useWsAwareRefetchInterval(
    DASHBOARD_POLL_INTERVAL_MS,
    options?.refetchInterval,
  )
  return useQuery({
    ...dashboardQueryOptions(),
    ...options,
    refetchInterval,
  })
}

export function useLogoutSession(options?: MutationOverrides<Ack, void>) {
  return useMutation({
    ...options,
    mutationFn: () => api.logoutSession(),
  })
}
