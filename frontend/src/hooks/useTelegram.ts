import { queryOptions, useMutation, useQuery } from '@tanstack/react-query'
import { generateIdempotencyKey } from '@/api/client'
import { api, queryKeys } from '@/api/endpoints'
import type { Ack, Telegram, ToggleRequest } from '@/types/api'
import type { MutationOverrides, QueryOverrides } from './types'
import { useInvalidatingMutation } from './useInvalidatingMutation'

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
  return useInvalidatingMutation(
    (payload: ToggleRequest) => api.updateTelegram(payload),
    (queryClient, updated) => {
      queryClient.setQueryData(queryKeys.telegram, updated)
    },
    options,
  )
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
