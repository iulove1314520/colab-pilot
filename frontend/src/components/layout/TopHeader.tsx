import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Bell,
  ChevronDown,
  Fingerprint,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover'
import { Tooltip } from '@/components/ui/Tooltip'
import { useAccounts, useHealth, useLogoutSession, useRealtimeControls } from '@/hooks'
import { getWsConnectionDisplay, HEALTH_PROVIDER_BADGE } from '@/lib/domainLabels'
import { cn, formatRelativeTime } from '@/lib/utils'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import type { Account, AuthMethod } from '@/types/api'
import { getPageTitle } from './navigation'

function getGoogleAccountDisplay(account: Account | null) {
  const isConnected = Boolean(account && account.status === 'connected')
  const label = isConnected
    ? (account?.email ?? account?.id ?? '已连接 Google')
    : '未授权 Google'
  const ariaLabel = isConnected
    ? `Google 账号已连接：${label}`
    : '未授权 Google 账号，前往连接'
  const initial = (account?.email ?? 'G').slice(0, 1).toUpperCase()
  return { isConnected, label, ariaLabel, initial }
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
      methodLabel: '7 天 HttpOnly 安全会话 Cookie',
      detail: passkeyRegistered
        ? '已绑定 Passkey，刷新页面保持登录状态。'
        : '刷新页面保持登录状态，可在安全设置中绑定 Passkey。',
    }
  }
  if (authMethod === 'bearer') {
    return {
      badgeTone: 'info' as const,
      badgeLabel: '已认证',
      methodLabel: '内存 Bearer 令牌会话',
      detail: '当前通过 Operator Bearer Token 进行接口认证。',
    }
  }
  return {
    badgeTone: 'active' as const,
    badgeLabel: '已认证',
    methodLabel: '管理端会话已激活',
    detail: '可在安全设置中管理 Passkey 登录凭据。',
  }
}

interface ProviderBadgeDisplay {
  tone: (typeof HEALTH_PROVIDER_BADGE)[keyof typeof HEALTH_PROVIDER_BADGE]['tone']
  label: string
}

function SessionMenuPopover({
  open,
  onOpenChange,
  loggingOut,
  sessionSummary,
  providerBadge,
  resolvedTheme,
  themeActionLabel,
  onToggleTheme,
  onLogout,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  loggingOut: boolean
  sessionSummary: ReturnType<typeof getSessionSummary>
  providerBadge: ProviderBadgeDisplay | null
  resolvedTheme: 'dark' | 'light'
  themeActionLabel: string
  onToggleTheme: () => void
  onLogout: () => void
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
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
            onClick={() => onOpenChange(false)}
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
            onClick={onLogout}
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

export function TopHeader() {
  const { pathname } = useLocation()
  const title = getPageTitle(pathname)
  const queryClient = useQueryClient()

  const resolvedTheme = useUiStore((s) => s.resolvedTheme)
  const toggleTheme = useUiStore((s) => s.toggleTheme)
  const wsState = useUiStore((s) => s.wsState)
  const wsCloseReason = useUiStore((s) => s.wsCloseReason)
  const notifications = useUiStore((s) => s.notifications)
  const markAllRead = useUiStore((s) => s.markAllNotificationsRead)

  const authenticated = useAuthStore((s) => s.authenticated)
  const authMethod = useAuthStore((s) => s.authMethod)
  const passkeyRegistered = useAuthStore((s) => s.passkeyRegistered)
  const markLoggedOut = useAuthStore((s) => s.markLoggedOut)
  const [sessionMenuOpen, setSessionMenuOpen] = React.useState(false)
  const [loggingOut, setLoggingOut] = React.useState(false)
  const logoutSessionMutation = useLogoutSession()
  const { disconnect: disconnectRealtime, reconnect: reconnectRealtime } = useRealtimeControls()

  const handleLogout = async () => {
    setSessionMenuOpen(false)
    setLoggingOut(true)
    try {
      await logoutSessionMutation.mutateAsync()
    } catch {
      // ignore network error on logout; still clear local session
    } finally {
      disconnectRealtime()
      queryClient.clear()
      markLoggedOut()
      setLoggingOut(false)
      toast.info('已退出登录')
    }
  }

  const sessionSummary = getSessionSummary(authenticated, authMethod, passkeyRegistered)
  const unreadCount = notifications.filter((n) => !n.read).length

  const { data: health } = useHealth()
  const { data: accountsPage } = useAccounts()

  const primaryAccount = accountsPage?.items[0] ?? null
  const googleAccount = getGoogleAccountDisplay(primaryAccount)

  const wsDisplay = getWsConnectionDisplay(wsState, wsCloseReason)
  const ConnIcon = wsState === 'connected' || wsState === 'reconnecting' ? Wifi : WifiOff
  const themeActionLabel = resolvedTheme === 'dark' ? '切换浅色主题' : '切换深色主题'

  const providerBadge = health?.provider
    ? {
        tone: HEALTH_PROVIDER_BADGE[health.provider].tone,
        label: HEALTH_PROVIDER_BADGE[health.provider].headerLabel,
      }
    : null

  return (
    <header className="pt-safe sticky top-0 z-30 border-b border-border-subtle bg-bg-surface/95 backdrop-blur-xs">
      <div className="flex h-13 items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold tracking-[-0.01em] text-text-primary sm:text-title-sm">
            {title}
          </span>
          {providerBadge ? (
            <Badge tone={providerBadge.tone} className="hidden sm:inline-flex">
              {providerBadge.label}
            </Badge>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Backend / WS status */}
          {wsState === 'connected' ? (
            <Badge tone={wsDisplay.tone} dot>
              <ConnIcon className="hidden h-3 w-3 sm:inline" aria-hidden="true" />
              <span className="hidden sm:inline">{wsDisplay.headerLabel}</span>
              <span className="sm:hidden">{wsDisplay.compactLabel}</span>
            </Badge>
          ) : (
            <Tooltip content={`${wsDisplay.headerLabel}，点击立即重连`}>
              <button
                type="button"
                onClick={reconnectRealtime}
                aria-label={`${wsDisplay.headerLabel}，点击立即重连`}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-xs border px-2 py-0.5 text-caption font-medium leading-4 whitespace-nowrap transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer',
                  wsDisplay.tone === 'warn'
                    ? 'bg-status-warn-bg text-status-warn border-status-warn/25'
                    : 'bg-status-danger-bg text-status-danger border-status-danger/25',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full bg-current',
                    wsState === 'reconnecting' && 'animate-pulse',
                  )}
                  aria-hidden="true"
                />
                <RefreshCw className="hidden h-3 w-3 sm:inline" aria-hidden="true" />
                <span className="hidden sm:inline">{wsDisplay.headerLabel}</span>
                <span className="sm:hidden">{wsDisplay.compactLabel}</span>
              </button>
            </Tooltip>
          )}

          {/* Notifications */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="消息通知"
                className="relative flex h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:bg-bg-subtle hover:text-text-primary cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 ? (
                  <span className="mono-num absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-1 text-micro font-semibold text-white">
                    {unreadCount}
                  </span>
                ) : null}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-80 max-w-[calc(100vw-1.5rem)]">
              <div className="flex items-center justify-between border-b border-border-subtle px-3.5 py-2.5">
                <span className="text-xs font-semibold text-text-primary">消息通知</span>
                {unreadCount > 0 ? (
                  <Button variant="ghost" size="sm" onClick={markAllRead}>
                    全部已读
                  </Button>
                ) : null}
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-border-subtle">
                {notifications.length === 0 ? (
                  <p className="py-8 text-center text-xs text-text-tertiary">暂无通知</p>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      className={cn(
                        'px-3.5 py-2.5 text-xs',
                        !n.read && 'bg-accent-muted/40',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-text-primary">{n.title}</span>
                        <span className="shrink-0 text-caption text-text-tertiary">
                          {formatRelativeTime(n.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-text-secondary leading-relaxed">{n.body}</p>
                    </div>
                  ))
                )}
              </div>
            </PopoverContent>
          </Popover>

          {/* Current Google Account (compact icon button on mobile, full pill on md+) */}
          <Tooltip content={googleAccount.ariaLabel}>
            <Link
              to="/settings?tab=account"
              aria-label={googleAccount.ariaLabel}
              className={cn(
                'relative flex h-8 w-8 items-center justify-center rounded-md border text-xs transition-colors md:h-auto md:w-auto md:justify-start md:gap-2 md:px-2.5 md:py-1',
                googleAccount.isConnected
                  ? 'border-border-subtle bg-bg-subtle/70 text-text-secondary hover:border-border-default hover:text-text-primary'
                  : 'border-status-warn/35 bg-status-warn-bg/60 text-status-warn hover:border-status-warn/60',
              )}
            >
              <span
                className={cn(
                  'relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-micro font-semibold md:h-4.5 md:w-4.5',
                  googleAccount.isConnected
                    ? 'bg-accent-muted text-accent-text'
                    : 'bg-status-warn/20 text-status-warn',
                )}
              >
                {googleAccount.initial}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full border border-bg-surface',
                    googleAccount.isConnected ? 'bg-status-active' : 'bg-status-warn',
                  )}
                />
              </span>
              <span className="hidden max-w-[140px] truncate md:inline">
                {googleAccount.label}
              </span>
            </Link>
          </Tooltip>

          {/* Theme Toggle (desktop/tablet top bar; moved into session menu on small screens) */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={themeActionLabel}
            className="hidden h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:bg-bg-subtle hover:text-text-primary cursor-pointer sm:flex"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {/* Unified Session Menu */}
          <SessionMenuPopover
            open={sessionMenuOpen}
            onOpenChange={setSessionMenuOpen}
            loggingOut={loggingOut}
            sessionSummary={sessionSummary}
            providerBadge={providerBadge}
            resolvedTheme={resolvedTheme}
            themeActionLabel={themeActionLabel}
            onToggleTheme={toggleTheme}
            onLogout={() => void handleLogout()}
          />
        </div>
      </div>
    </header>
  )
}
