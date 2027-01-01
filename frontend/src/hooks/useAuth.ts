import * as React from 'react'
import { useMutation } from '@tanstack/react-query'
import { api } from '@/api/endpoints'
import type { AuthSessionStatus, WebAuthnOptionsJson } from '@/types/api'
import type { MutationOverrides } from './types'

export function useAuthSessionCheck(
  enabled: boolean,
  handlers: {
    onSuccess: (status: AuthSessionStatus) => void
    onError: (err: unknown) => void
  },
) {
  const { onSuccess, onError } = handlers

  React.useEffect(() => {
    if (!enabled) return
    let cancelled = false
    api
      .getAuthSession()
      .then((status) => {
        if (!cancelled) onSuccess(status)
      })
      .catch((err: unknown) => {
        if (!cancelled) onError(err)
      })
    return () => {
      cancelled = true
    }
  }, [enabled, onSuccess, onError])
}

export function useLoginWithToken(options?: MutationOverrides<AuthSessionStatus, string>) {
  return useMutation({
    ...options,
    mutationFn: (token: string) => api.loginWithToken(token),
  })
}

export function usePasskeyLoginOptions(options?: MutationOverrides<WebAuthnOptionsJson, void>) {
  return useMutation({
    ...options,
    mutationFn: () => api.getPasskeyLoginOptions(),
  })
}

export function useVerifyPasskeyLogin(
  options?: MutationOverrides<AuthSessionStatus, Record<string, unknown>>,
) {
  return useMutation({
    ...options,
    mutationFn: (credential: Record<string, unknown>) => api.verifyPasskeyLogin(credential),
  })
}
