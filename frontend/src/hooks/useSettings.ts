import { queryOptions, useMutation, useQuery } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { Ack, PasskeySummary, Settings, WebAuthnOptionsJson } from '@/types/api'
import { invalidatePasskeys, invalidateSettingsState } from './invalidation'
import type { MutationOverrides, QueryOverrides } from './types'
import { useInvalidatingMutation } from './useInvalidatingMutation'

export function settingsQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.settings,
    queryFn: () => api.getSettings(),
  })
}

export function passkeysQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.passkeys,
    queryFn: () => api.getPasskeys(),
  })
}

export function useSettings(options?: QueryOverrides) {
  return useQuery({
    ...settingsQueryOptions(),
    ...options,
  })
}

export function usePasskeys(options?: QueryOverrides) {
  return useQuery({
    ...passkeysQueryOptions(),
    ...options,
  })
}

export function useUpdateSettings(options?: MutationOverrides<Settings, Settings>) {
  return useInvalidatingMutation(
    (payload: Settings) => api.updateSettings(payload),
    (queryClient, updated) => {
      queryClient.setQueryData(queryKeys.settings, updated)
      void invalidateSettingsState(queryClient)
    },
    options,
  )
}

export function useDeletePasskey(options?: MutationOverrides<Ack, string>) {
  return useInvalidatingMutation(
    (id: string) => api.deletePasskey(id),
    (queryClient) => invalidatePasskeys(queryClient),
    options,
  )
}

export function usePasskeyRegisterOptions(
  options?: MutationOverrides<WebAuthnOptionsJson, void>,
) {
  return useMutation({
    ...options,
    mutationFn: () => api.getPasskeyRegisterOptions(),
  })
}

export function useVerifyPasskeyRegister(
  options?: MutationOverrides<
    PasskeySummary,
    { credential: Record<string, unknown>; label: string }
  >,
) {
  return useInvalidatingMutation(
    ({ credential, label }: { credential: Record<string, unknown>; label: string }) =>
      api.verifyPasskeyRegister(credential, label),
    (queryClient) => invalidatePasskeys(queryClient),
    options,
  )
}
