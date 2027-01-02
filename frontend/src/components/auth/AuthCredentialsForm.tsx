import * as React from 'react'
import { CircleAlert, Fingerprint, Info, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Input, Label } from '@/components/ui/Input'
import {
  useLoginWithToken,
  usePasskeyLoginOptions,
  useVerifyPasskeyLogin,
} from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import {
  isWebAuthnSupported,
  parseRequestOptionsFromJSON,
  serializeAssertionCredential,
} from '@/lib/webauthn'
import { useAuthStore } from '@/stores/authStore'
import type { AuthSessionStatus } from '@/types/api'

export function BrandMarkLarge() {
  return (
    <svg viewBox="0 0 32 32" className="h-9 w-9" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="var(--bg-elevated)" stroke="var(--border-default)" />
      <path d="M9.5 11.25C9.5 10.28 10.28 9.5 11.25 9.5H17.5C18.47 9.5 19.25 10.28 19.25 11.25V13H13V19H19.25V20.75C19.25 21.72 18.47 22.5 17.5 22.5H11.25C10.28 22.5 9.5 21.72 9.5 20.75V11.25Z" fill="var(--text-primary)" />
      <rect x="17" y="14.5" width="5.5" height="3" rx="0.75" fill="var(--accent)" />
      <circle cx="21" cy="11.25" r="1.25" fill="var(--accent)" />
    </svg>
  )
}

export function AuthCredentialsForm({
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
        setErrorMsg(formatApiError(err, 'Passkey 登录失败，请重试。', { unauthorized: 'Passkey 验证失败，请重试。' }))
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
      setErrorMsg(formatApiError(err, '令牌验证失败，请检查后重试。', { unauthorized: 'Operator Token 无效，请检查后重试。' }))
    } finally {
      setTokenLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      {displayError ? (
        <Callout tone="danger" role="alert" icon={<CircleAlert className="h-3.5 w-3.5" />}>
          <span>{displayError}</span>
        </Callout>
      ) : null}

      {showPasskeyHttpsHint ? (
        <Callout tone="warn" role="status" icon={<Info className="h-3.5 w-3.5" />}>
          <span>
            当前账号已绑定 Passkey，但 Passkey 登录需要 HTTPS 安全连接或受支持的浏览器。请改用
            HTTPS 访问，或使用下方 Operator Token 登录。
          </span>
        </Callout>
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
