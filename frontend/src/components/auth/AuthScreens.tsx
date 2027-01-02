import { LogOut, RefreshCw, ServerOff } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { useAuthSessionActions } from '@/hooks'
import { useAuthStore } from '@/stores/authStore'
import type { AuthSessionStatus } from '@/types/api'
import { AuthCredentialsForm, BrandMarkLarge } from './AuthCredentialsForm'

export function LoginScreen() {
  const applySessionStatus = useAuthStore((s) => s.applySessionStatus)

  const handleAuthenticated = (status: AuthSessionStatus, method: 'passkey' | 'token') => {
    applySessionStatus(status)
    toast.success(
      method === 'passkey' ? 'Passkey 登录成功' : '登录成功，7 天内免重复登录',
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
            登录成功后将保持 7 天安全登录状态，刷新页面无需重复输入。
          </p>
        </div>
      </div>
    </div>
  )
}

export function BackendUnreachableScreen({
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
          <Callout
            tone="warn"
            role="alert"
            icon={<ServerOff className="h-4 w-4" />}
            title="服务连接异常"
            className="gap-2.5 py-2.5"
          >
            <p className="mt-1 leading-relaxed text-text-secondary">
              {outageError ?? '无法获取后端会话状态，请稍后重试。'}
            </p>
          </Callout>

          <Button type="button" variant="primary" size="lg" className="w-full" onClick={onRetry}>
            <RefreshCw className="h-4 w-4" />
            重试连接
          </Button>
        </div>
      </div>
    </div>
  )
}

export function ReauthModal() {
  const { completeReauth, clearLocalSession } = useAuthSessionActions()

  const handleAuthenticated = (status: AuthSessionStatus, method: 'passkey' | 'token') => {
    completeReauth(status)
    toast.success(method === 'passkey' ? 'Passkey 重新认证成功' : '重新认证成功，已恢复会话')
  }

  const handleSignOutAndClear = () => {
    clearLocalSession()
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
