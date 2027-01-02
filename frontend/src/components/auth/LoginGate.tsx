import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  CircleAlert,
  Fingerprint,
  Info,
  KeyRound,
  LoaderCircle,
  LogOut,
  RefreshCw,
  ServerOff,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Input, Label } from '@/components/ui/Input'
import {
  useAuthSessionCheck,
  useLoginWithToken,
  usePasskeyLoginOptions,
  useVerifyPasskeyLogin,
} from '@/hooks'
import {
  isWebAuthnSupported,
  parseRequestOptionsFromJSON,
  serializeAssertionCredential,
} from '@/lib/webauthn'
import { useAuthStore } from '@/stores/authStore'
import type { AuthSessionStatus } from '@/types/api'

function BrandMarkLarge() {
  return (
    <svg viewBox="0 0 32 32" className="h-9 w-9" aria-hidden="true">
      <rect
        width="32"
        height="32"
        rx="7"
        fill="var(--bg-elevated)"
        stroke="var(--border-default)"
      />
      <path
        d="M9.5 11.25C9.5 10.28 10.28 9.5 11.25 9.5H17.5C18.47 9.5 19.25 10.28 19.25 11.25V13H13V19H19.25V20.75C19.25 21.72 18.47 22.5 17.5 22.5H11.25C10.28 22.5 9.5 21.72 9.5 20.75V11.25Z"
        fill="var(--text-primary)"
      />
      <rect x="17" y="14.5" width="5.5" height="3" rx="0.75" fill="var(--accent)" />
      <circle cx="21" cy="11.25" r="1.25" fill="var(--accent)" />
    </svg>
  )
}

function isBackendOutageError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status?: unknown }).status
    if (typeof status === 'number') {
      return status >= 500 || status === 0
    }
  }
  return true
}

function getOutageErrorSummary(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim()
  }
  return '无法连接到后端服务，请检查服务是否正在重启或网络连接是否正常。'
}

function AuthCredentialsForm({
  tokenInputId,
  submitLabel,
  onAuthenticated,
}: {
  tokenInputId: string
  submitLabel: string
  onAuthenticated: (status: AuthSessionStatus, method: 'passkey' | 'token') => void
}) {
  const passkeyRegistered = useAuthStore((s) => s.passkeyRegistered)
  const lastAuthError = useAuthStore((s) => s.lastAuthError)

  const [token, setToken] = React.useState('')
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null)
  const [tokenLoading, setTokenLoading] = React.useState(false)
  const [passkeyLoading, setPasskeyLoading] = React.useState(false)

  const passkeyLoginOptionsMutation = usePasskeyLoginOptions()
  const verifyPasskeyLoginMutation = useVerifyPasskeyLogin()
  const loginWithTokenMutation = useLoginWithToken()

  const webAuthnSupported = isWebAuthnSupported()
  const canUsePasskey = passkeyRegistered && webAuthnSupported
  const showPasskeyHttpsHint = passkeyRegistered && !webAuthnSupported
  const displayError = errorMsg ?? lastAuthError

  const handlePasskeyLogin = async () => {
    setErrorMsg(null)
    setPasskeyLoading(true)
    try {
      const optionsJson = await passkeyLoginOptionsMutation.mutateAsync()
      const publicKey = parseRequestOptionsFromJSON(optionsJson)
      const cred = (await navigator.credentials.get({
        publicKey,
      })) as PublicKeyCredential | null
      if (!cred) {
        setErrorMsg('已取消 Passkey 验证')
        return
      }
      const serialized = serializeAssertionCredential(cred)
      const status = await verifyPasskeyLoginMutation.mutateAsync(serialized)
      onAuthenticated(status, 'passkey')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setErrorMsg('已取消或超时，请重试 Passkey 验证。')
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Passkey 登录失败，请重试。')
      }
    } finally {
      setPasskeyLoading(false)
    }
  }

  const handleTokenLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!token.trim()) return
    setErrorMsg(null)
    setTokenLoading(true)
    try {
      const status = await loginWithTokenMutation.mutateAsync(token.trim())
      setToken('')
      onAuthenticated(status, 'token')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '令牌验证失败，请检查后重试。')
    } finally {
      setTokenLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      {displayError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-status-danger/30 bg-status-danger-bg px-3 py-2 text-xs text-status-danger"
        >
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{displayError}</span>
        </div>
      ) : null}

      {showPasskeyHttpsHint ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            当前账号已绑定 Passkey，但 Passkey 登录需要 HTTPS 安全连接或受支持的浏览器。请改用
            HTTPS 访问，或使用下方 Operator Token 登录。
          </span>
        </div>
      ) : null}

      {canUsePasskey ? (
        <>
          <Button
            type="button"
            variant="primary"
            size="lg"
            className="w-full"
            loading={passkeyLoading}
            onClick={() => void handlePasskeyLogin()}
          >
            <Fingerprint className="h-4 w-4" />
            使用 Passkey / 1Password 登录
          </Button>
          <div className="relative flex items-center py-0.5">
            <div className="flex-1 border-t border-border-subtle" />
            <span className="px-2.5 text-caption text-text-tertiary">或使用管理端令牌</span>
            <div className="flex-1 border-t border-border-subtle" />
          </div>
        </>
      ) : null}

      <form className="space-y-3" onSubmit={(e) => void handleTokenLogin(e)}>
        <div>
          <Label htmlFor={tokenInputId}>Operator Token</Label>
          <Input
            id={tokenInputId}
            type="password"
            autoComplete="current-password"
            placeholder="输入管理端访问令牌"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          variant={canUsePasskey ? 'secondary' : 'primary'}
          size="lg"
          className="w-full"
          disabled={!token.trim()}
          loading={tokenLoading}
        >
          <KeyRound className="h-4 w-4" />
          {submitLabel}
        </Button>
      </form>
    </div>
  )
}

export function LoginScreen() {
  const applySessionStatus = useAuthStore((s) => s.applySessionStatus)

  const handleAuthenticated = (status: AuthSessionStatus, method: 'passkey' | 'token') => {
    applySessionStatus(status)
    toast.success(
      method === 'passkey' ? 'Passkey 登录成功' : '登录成功，会话 Cookie 有效期 7 天',
    )
  }

  return (
    <div className="pt-safe pb-safe flex min-h-dvh w-full flex-col items-center justify-center bg-bg-base px-4 py-8 text-text-primary">
      <div className="w-full max-w-[380px] space-y-6">
        <div className="flex flex-col items-center text-center">
          <BrandMarkLarge />
          <h1 className="mt-3.5 text-lg font-semibold tracking-[-0.02em] text-text-primary">
            Colab Pilot
          </h1>
          <p className="mt-1 text-xs text-text-tertiary">
            私人 Google Colab GPU 调度与实例管理平台
          </p>
        </div>

        <div className="rounded-lg border border-border-default bg-bg-surface p-5 shadow-surface space-y-4">
          <AuthCredentialsForm
            tokenInputId="login-operator-token"
            submitLabel="登录管理面板"
            onAuthenticated={handleAuthenticated}
          />

          <p className="text-center text-caption text-text-tertiary leading-relaxed">
            登录成功后由服务端下发 7 天 HttpOnly 安全会话 Cookie，刷新页面无需重复输入。
          </p>
        </div>
      </div>
    </div>
  )
}

function BackendUnreachableScreen({
  outageError,
  onRetry,
}: {
  outageError: string | null
  onRetry: () => void
}) {
  return (
    <div className="pt-safe pb-safe flex min-h-dvh w-full flex-col items-center justify-center bg-bg-base px-4 py-8 text-text-primary">
      <div className="w-full max-w-[400px] space-y-6">
        <div className="flex flex-col items-center text-center">
          <BrandMarkLarge />
          <h1 className="mt-3.5 text-lg font-semibold tracking-[-0.02em] text-text-primary">
            无法连接到后端服务
          </h1>
          <p className="mt-1 text-xs text-text-tertiary">
            后端可能正在重启或暂时不可用，当前未清除您的登录会话。
          </p>
        </div>

        <div className="rounded-lg border border-border-default bg-bg-surface p-5 shadow-surface space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2.5 text-xs text-status-warn"
          >
            <ServerOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <div className="font-medium text-text-primary">服务连接异常</div>
              <p className="leading-relaxed text-text-secondary">
                {outageError ?? '无法获取后端会话状态，请稍后重试。'}
              </p>
            </div>
          </div>

          <Button type="button" variant="primary" size="lg" className="w-full" onClick={onRetry}>
            <RefreshCw className="h-4 w-4" />
            重试连接
          </Button>
        </div>
      </div>
    </div>
  )
}

function ReauthModal() {
  const queryClient = useQueryClient()
  const applySessionStatus = useAuthStore((s) => s.applySessionStatus)
  const markLoggedOut = useAuthStore((s) => s.markLoggedOut)

  const handleAuthenticated = (status: AuthSessionStatus, method: 'passkey' | 'token') => {
    applySessionStatus(status)
    void queryClient.invalidateQueries()
    toast.success(method === 'passkey' ? 'Passkey 重新认证成功' : '重新认证成功，已恢复会话')
  }

  const handleSignOutAndClear = () => {
    queryClient.clear()
    markLoggedOut()
    toast.info('已退出登录并清除本地缓存数据')
  }

  return (
    <Dialog open>
      <DialogContent
        dismissible={false}
        title="会话已过期，请重新登录"
        description="重新验证身份后将继续当前操作，页面中尚未保存的表单编辑内容将被保留。"
        className="max-w-[420px]"
      >
        <div className="space-y-4">
          <AuthCredentialsForm
            tokenInputId="reauth-operator-token"
            submitLabel="重新验证并继续"
            onAuthenticated={handleAuthenticated}
          />

          <div className="border-t border-border-subtle pt-3">
            <Button
              type="button"
              variant="ghost"
              size="md"
              className="w-full text-status-danger hover:bg-status-danger-bg hover:text-status-danger"
              onClick={handleSignOutAndClear}
            >
              <LogOut className="h-4 w-4" />
              退出登录并清除缓存数据
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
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
