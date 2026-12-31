import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { Account, Ack, OAuthExchangeRequest, OAuthStartResponse } from '@/types/api'
import { invalidateAccountState } from './invalidation'
import type { MutationOverrides, QueryOverrides } from './types'

export function accountsQueryOptions(limit = 20, offset = 0) {
  return queryOptions({
    queryKey: queryKeys.accounts,
    queryFn: () => api.getAccounts(limit, offset),
  })
}

export function useAccounts(options?: QueryOverrides) {
  return useQuery({
    ...accountsQueryOptions(),
    ...options,
  })
}

export function useStartGoogleOAuth(options?: MutationOverrides<OAuthStartResponse, void>) {
  return useMutation({
    ...options,
    mutationFn: () => api.startGoogleOAuth(),
  })
}

export function useCompleteGoogleOAuth(
  options?: MutationOverrides<Account, OAuthExchangeRequest>,
) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (body: OAuthExchangeRequest) => api.completeGoogleOAuth(body),
    onSuccess: (...args) => {
      void invalidateAccountState(queryClient)
      onSuccess?.(...args)
    },
  })
}

export function useLogoutAccount(options?: MutationOverrides<Ack, string>) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (id: string) => api.logoutAccount(id),
    onSuccess: (...args) => {
      void invalidateAccountState(queryClient)
      onSuccess?.(...args)
    },
  })
}
