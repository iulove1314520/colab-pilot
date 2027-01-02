import * as React from 'react'
import {
  ChevronDown,
  Fingerprint,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover'
import { Tooltip } from '@/components/ui/Tooltip'
import {
  useAuthSessionActions,
  useLogoutSession,
  useRealtimeControls,
} from '@/hooks'
import type { HEALTH_PROVIDER_BADGE } from '@/lib/domainLabels'
import { useAuthStore } from '@/stores/authStore'
import type { AuthMethod } from '@/types/api'

export interface ProviderBadgeDisplay {
  tone: (typeof HEALTH_PROVIDER_BADGE)[keyof typeof HEALTH_PROVIDER_BADGE]['tone']
  label: string
}

function getSessionSummary(
  authenticated: boolean,
  authMethod: AuthMethod,
  passkeyRegistered: boolean,
) {
  if (!authenticated) {
    return {
      badgeTone: 'neutral' as const,
      badgeLabel: '未认证',
      methodLabel: '当前未建立管理端会话',
      detail: '请前往登录页使用 Passkey 或访问令牌重新登录。',
    }
  }
  if (authMethod === 'cookie') {
    return {
      badgeTone: 'active' as const,
      badgeLabel: '已认证',
      methodLabel: '安全登录会话（有效期 7 天）',
      detail: passkeyRegistered
        ? '已绑定 Passkey，刷新页面保持登录状态。'
        : '刷新页面保持登录状态，可在安全设置中绑定 Passkey。',
    }
  }
  if (authMethod === 'bearer') {
    return {
      badgeTone: 'info' as const,
      badgeLabel: '已认证',
      methodLabel: '临时访问令牌会话',
      detail: '当前使用访问令牌进行认证，关闭页面后将自动清除。',
    }
  }
  return {
    badgeTone: 'active' as const,
    badgeLabel: '已认证',
    methodLabel: '管理端会话已激活',
    detail: '可在安全设置中管理 Passkey 登录凭据。',
  }
}

interface HeaderSessionMenuProps {
  providerBadge: ProviderBadgeDisplay | null
  resolvedTheme: 'dark' | 'light'
  themeActionLabel: string
  onToggleTheme: () => void
}

export function HeaderSessionMenu({
  providerBadge,
  resolvedTheme,
  themeActionLabel,
  onToggleTheme,
}: HeaderSessionMenuProps) {
  const authenticated = useAuthStore((s) => s.authenticated)
  const authMethod = useAuthStore((s) => s.authMethod)
  const passkeyRegistered = useAuthStore((s) => s.passkeyRegistered)
  const { clearLocalSession } = useAuthSessionActions()
  const [open, setOpen] = React.useState(false)
  const [loggingOut, setLoggingOut] = React.useState(false)
  const logoutSessionMutation = useLogoutSession()
  const { disconnect: disconnectRealtime } = useRealtimeControls()

  const handleLogout = async () => {
    setOpen(false)
    setLoggingOut(true)
    try {
      await logoutSessionMutation.mutateAsync()
    } catch {
      // ignore network error on logout; still clear local session
    } finally {
      disconnectRealtime()
      clearLocalSession()
      setLoggingOut(false)
      toast.info('已退出登录')
    }
  }

  const sessionSummary = getSessionSummary(authenticated, authMethod, passkeyRegistered)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content="管理端会话与退出登录">
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            loading={loggingOut}
            aria-label="管理端会话菜单"
            className="gap-1.5"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-status-active" aria-hidden="true" />
            <span className="hidden sm:inline">会话</span>
            <ChevronDown className="h-3 w-3 text-text-tertiary" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent aria-label="管理端会话菜单" className="w-72 max-w-[calc(100vw-1.5rem)]">
        <div className="space-y-1.5 border-b border-border-subtle px-3.5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-text-primary">管理端会话</span>
            <div className="flex items-center gap-1.5">
              {providerBadge ? (
                <Badge tone={providerBadge.tone}>{providerBadge.label}</Badge>
              ) : null}
              <Badge tone={sessionSummary.badgeTone} dot>
                {sessionSummary.badgeLabel}
              </Badge>
            </div>
          </div>
          <p className="text-xs font-medium text-text-primary">{sessionSummary.methodLabel}</p>
          <p className="text-caption leading-relaxed text-text-tertiary">
            {sessionSummary.detail}
          </p>
        </div>

        <div className="p-1.5 space-y-0.5">
          <Link
            to="/settings?tab=security"
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs text-text-secondary hover:bg-bg-subtle hover:text-text-primary transition-colors"
          >
            <Fingerprint className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Passkey 与安全设置</span>
          </Link>

          <button
            type="button"
            onClick={onToggleTheme}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs text-text-secondary hover:bg-bg-subtle hover:text-text-primary transition-colors cursor-pointer sm:hidden"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{themeActionLabel}</span>
          </button>

          <button
            type="button"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs text-status-danger hover:bg-status-danger-bg transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-45"
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{loggingOut ? '正在退出...' : '退出登录'}</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
