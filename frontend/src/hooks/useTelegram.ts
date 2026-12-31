import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { generateIdempotencyKey } from '@/api/client'
import { api, queryKeys } from '@/api/endpoints'
import type { Ack, Telegram, ToggleRequest } from '@/types/api'
import type { MutationOverrides, QueryOverrides } from './types'

export function telegramQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.telegram,
    queryFn: () => api.getTelegram(),
  })
}

export function useTelegram(options?: QueryOverrides) {
  return useQuery({
    ...telegramQueryOptions(),
    ...options,
  })
}

export function useUpdateTelegram(options?: MutationOverrides<Telegram, ToggleRequest>) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (payload: ToggleRequest) => api.updateTelegram(payload),
    onSuccess: (updated, ...restArgs) => {
      queryClient.setQueryData(queryKeys.telegram, updated)
      onSuccess?.(updated, ...restArgs)
    },
  })
}

/**
 * Explicitly triggered ONLY by operator click. Never auto-invoked on mount.
 */
export function useTestTelegram(options?: MutationOverrides<Ack, void>) {
  return useMutation({
    ...options,
    mutationFn: () => api.testTelegram(generateIdempotencyKey()),
  })
}
