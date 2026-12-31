import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { Session } from '@/types/api'
import { invalidateSessionState } from './invalidation'
import { useWsAwareRefetchInterval } from './polling'
import type { MutationOverrides, QueryOverrides } from './types'

export const SESSIONS_POLL_INTERVAL_MS = 15_000
export const SESSION_LOGS_POLL_INTERVAL_MS = 8_000

export function sessionsQueryOptions(limit = 20, offset = 0) {
  return queryOptions({
    queryKey: queryKeys.sessions,
    queryFn: () => api.getSessions(limit, offset),
    refetchInterval: SESSIONS_POLL_INTERVAL_MS,
  })
}

export function sessionMetricsQueryOptions(id: string | undefined) {
  return queryOptions({
    queryKey: queryKeys.sessionMetrics(id ?? 'none'),
    queryFn: () => api.getSessionMetrics(id!),
    enabled: Boolean(id),
    refetchInterval: SESSIONS_POLL_INTERVAL_MS,
  })
}

export function sessionLogsQueryOptions(id: string | undefined, limit = 100) {
  return queryOptions({
    queryKey: queryKeys.sessionLogs(id ?? 'none'),
    queryFn: () => api.getSessionLogs(id!, limit),
    enabled: Boolean(id),
    refetchInterval: SESSION_LOGS_POLL_INTERVAL_MS,
  })
}

export function useSessions(options?: QueryOverrides) {
  const refetchInterval = useWsAwareRefetchInterval(
    SESSIONS_POLL_INTERVAL_MS,
    options?.refetchInterval,
  )
  return useQuery({
    ...sessionsQueryOptions(),
    ...options,
    refetchInterval,
  })
}

export function useSessionMetrics(id: string | undefined, options?: QueryOverrides) {
  return useQuery({
    ...sessionMetricsQueryOptions(id),
    ...options,
  })
}

export function useSessionLogs(
  id: string | undefined,
  options?: QueryOverrides & { limit?: number },
) {
  const { limit, ...queryOverrides } = options ?? {}
  const refetchInterval = useWsAwareRefetchInterval(
    SESSION_LOGS_POLL_INTERVAL_MS,
    queryOverrides.refetchInterval,
  )
  return useQuery({
    ...sessionLogsQueryOptions(id, limit),
    ...queryOverrides,
    refetchInterval,
  })
}

export function useClaimSession(options?: MutationOverrides<Session, string>) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (id: string) => api.claimSession(id),
    onSuccess: (...args) => {
      void invalidateSessionState(queryClient)
      onSuccess?.(...args)
    },
  })
}

export function useExtendSession(
  options?: MutationOverrides<Session, { id: string; minutes: number }>,
) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: ({ id, minutes }: { id: string; minutes: number }) =>
      api.extendSession(id, { minutes }),
    onSuccess: (...args) => {
      void invalidateSessionState(queryClient)
      onSuccess?.(...args)
    },
  })
}

export function useStopSession(options?: MutationOverrides<Session, string>) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (id: string) => api.stopSession(id),
    onSuccess: (...args) => {
      void invalidateSessionState(queryClient)
      onSuccess?.(...args)
    },
  })
}
