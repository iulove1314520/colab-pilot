import * as React from 'react'
import { LoaderCircle } from 'lucide-react'
import { useAuthSessionCheck } from '@/hooks'
import { formatApiError, getApiErrorStatus } from '@/lib/domainLabels'
import { useAuthStore } from '@/stores/authStore'
import type { AuthSessionStatus } from '@/types/api'
import { BackendUnreachableScreen, LoginScreen, ReauthModal } from './AuthScreens'

export { LoginScreen } from './AuthScreens'

function isBackendOutageError(err: unknown): boolean {
  const status = getApiErrorStatus(err)
  if (status !== null) {
    return status >= 500 || status === 0
  }
  return true
}

function getOutageErrorSummary(err: unknown): string {
  return formatApiError(
    err,
    '无法连接到后端服务，请检查服务是否正在重启或网络连接是否正常。',
    undefined,
    { preferLocalizedMessage: true },
  )
}

export function AuthGate({
  children,
  enforceGate = true,
}: {
  children: React.ReactNode
  enforceGate?: boolean
}) {
  const authStatus = useAuthStore((s) => s.authStatus)
  const outageError = useAuthStore((s) => s.outageError)
  const authenticated = useAuthStore((s) => s.authenticated)
  const operatorToken = useAuthStore((s) => s.operatorToken)
  const startSessionCheck = useAuthStore((s) => s.startSessionCheck)
  const applySessionStatus = useAuthStore((s) => s.applySessionStatus)
  const markLoggedOut = useAuthStore((s) => s.markLoggedOut)
  const markBackendUnreachable = useAuthStore((s) => s.markBackendUnreachable)

  const needsStartupCheck =
    enforceGate && authStatus === 'checking' && !authenticated && !operatorToken

  const handleSessionCheckSuccess = React.useCallback(
    (status: AuthSessionStatus) => {
      applySessionStatus(status)
    },
    [applySessionStatus],
  )

  const handleSessionCheckError = React.useCallback(
    (err: unknown) => {
      if (isBackendOutageError(err)) {
        markBackendUnreachable(getOutageErrorSummary(err))
      } else {
        markLoggedOut()
      }
    },
    [markBackendUnreachable, markLoggedOut],
  )

  useAuthSessionCheck(needsStartupCheck, {
    onSuccess: handleSessionCheckSuccess,
    onError: handleSessionCheckError,
  })

  if (!enforceGate) {
    return <>{children}</>
  }

  if (needsStartupCheck) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-bg-base text-text-secondary">
        <div className="flex items-center gap-2 text-xs">
          <LoaderCircle className="h-4 w-4 animate-spin text-accent-text" />
          <span>正在验证会话状态...</span>
        </div>
      </div>
    )
  }

  if (authStatus === 'backend_unreachable') {
    return (
      <BackendUnreachableScreen
        outageError={outageError}
        onRetry={() => startSessionCheck()}
      />
    )
  }

  if (authStatus === 'unauthenticated' && !authenticated && !operatorToken) {
    return <LoginScreen />
  }

  return (
    <>
      {children}
      {authStatus === 'session_expired' ? <ReauthModal /> : null}
    </>
  )
}
