import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { Ack, PasskeySummary, Settings, WebAuthnOptionsJson } from '@/types/api'
import { invalidatePasskeys, invalidateSettingsState } from './invalidation'
import type { MutationOverrides, QueryOverrides } from './types'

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
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (payload: Settings) => api.updateSettings(payload),
    onSuccess: (updated, ...restArgs) => {
      queryClient.setQueryData(queryKeys.settings, updated)
      void invalidateSettingsState(queryClient)
      onSuccess?.(updated, ...restArgs)
    },
  })
}

export function useDeletePasskey(options?: MutationOverrides<Ack, string>) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (id: string) => api.deletePasskey(id),
    onSuccess: (...args) => {
      void invalidatePasskeys(queryClient)
      onSuccess?.(...args)
    },
  })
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
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: ({ credential, label }) => api.verifyPasskeyRegister(credential, label),
    onSuccess: (...args) => {
      void invalidatePasskeys(queryClient)
      onSuccess?.(...args)
    },
  })
}
