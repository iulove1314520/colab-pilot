import { create } from 'zustand'
import type { AuthMethod, AuthSessionStatus } from '@/types/api'

export type AuthStatus =
  | 'checking'
  | 'authenticated'
  | 'unauthenticated'
  | 'session_expired'
  | 'backend_unreachable'

/**
 * Operator bearer token is kept STRICTLY in memory (never localStorage).
 * Supports both HttpOnly cookie sessions (v0.6.0) and backwards-compatible Bearer tokens.
 */
interface AuthState {
  authStatus: AuthStatus
  outageError: string | null
  operatorToken: string
  lastAuthError: string | null
  authenticated: boolean
  authMethod: AuthMethod
  passkeyRegistered: boolean
  passkeySupported: boolean
  startSessionCheck: () => void
  markBackendUnreachable: (detail: string) => void
  markSessionExpired: (reason?: string) => void
  setOperatorToken: (token: string) => void
  clearOperatorToken: (reason?: string) => void
  applySessionStatus: (status: AuthSessionStatus) => void
  setPasskeyRegistered: (registered: boolean) => void
  markLoggedOut: (reason?: string) => void
}

export const useAuthStore = create<AuthState>((set) => ({
  authStatus: 'checking',
  outageError: null,
  operatorToken: '',
  lastAuthError: null,
  authenticated: false,
  authMethod: 'none',
  passkeyRegistered: false,
  passkeySupported: false,
  startSessionCheck: () =>
    set({
      authStatus: 'checking',
      outageError: null,
    }),
  markBackendUnreachable: (detail) =>
    set({
      authStatus: 'backend_unreachable',
      outageError: detail,
      authenticated: false,
      authMethod: 'none',
    }),
  markSessionExpired: (reason) =>
    set((state) => {
      if (state.authStatus === 'session_expired') {
        return state
      }
      if (state.authStatus !== 'authenticated' && !state.authenticated && !state.operatorToken) {
        return {
          operatorToken: '',
          authStatus: 'unauthenticated',
          authenticated: false,
          authMethod: 'none',
          outageError: null,
          lastAuthError: reason ?? state.lastAuthError,
        }
      }
      return {
        operatorToken: '',
        authStatus: 'session_expired',
        authenticated: false,
        authMethod: 'none',
        outageError: null,
        lastAuthError: reason ?? '管理端登录状态已失效，请重新登录。',
      }
    }),
  setOperatorToken: (token) => {
    const trimmed = token.trim()
    set({
      operatorToken: trimmed,
      authStatus: trimmed ? 'authenticated' : 'unauthenticated',
      authenticated: Boolean(trimmed),
      authMethod: trimmed ? 'bearer' : 'none',
      outageError: null,
      lastAuthError: null,
    })
  },
  clearOperatorToken: (reason) =>
    set({
      operatorToken: '',
      authStatus: 'unauthenticated',
      authenticated: false,
      authMethod: 'none',
      outageError: null,
      lastAuthError: reason ?? null,
    }),
  applySessionStatus: (status) =>
    set((state) => ({
      authStatus: status.authenticated ? 'authenticated' : 'unauthenticated',
      outageError: null,
      authenticated: status.authenticated,
      authMethod: status.method,
      passkeyRegistered: status.passkey_registered,
      passkeySupported: status.passkey_supported,
      lastAuthError: status.authenticated ? null : state.lastAuthError,
    })),
  setPasskeyRegistered: (registered) =>
    set({
      passkeyRegistered: registered,
    }),
  markLoggedOut: (reason) =>
    set({
      operatorToken: '',
      authStatus: 'unauthenticated',
      authenticated: false,
      authMethod: 'none',
      outageError: null,
      lastAuthError: reason ?? null,
    }),
}))
