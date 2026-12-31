import { queryOptions, useMutation, useQuery } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { Account, Ack, OAuthExchangeRequest, OAuthStartResponse } from '@/types/api'
import { invalidateAccountState } from './invalidation'
import type { MutationOverrides, QueryOverrides } from './types'
import { useInvalidatingMutation } from './useInvalidatingMutation'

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
  return useInvalidatingMutation(
    (body: OAuthExchangeRequest) => api.completeGoogleOAuth(body),
    (queryClient) => invalidateAccountState(queryClient),
    options,
  )
}

export function useLogoutAccount(options?: MutationOverrides<Ack, string>) {
  return useInvalidatingMutation(
    (id: string) => api.logoutAccount(id),
    (queryClient) => invalidateAccountState(queryClient),
    options,
  )
}
