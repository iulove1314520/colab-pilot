import * as React from 'react'
import { AlertTriangle, LogIn, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { getWsConnectionDisplay } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'

function RetryCountdownText({ nextRetryAt }: { nextRetryAt: number }) {
  const [now, setNow] = React.useState(() => Date.now())

  React.useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  const remainingSeconds = Math.max(1, Math.ceil((nextRetryAt - now) / 1000))
  return <>（约 {remainingSeconds} 秒后自动重试）</>
}

export interface ConnectionBannerProps {
  onReconnect: () => void
}

export function ConnectionBanner({ onReconnect }: ConnectionBannerProps) {
  const wsState = useUiStore((s) => s.wsState)
  const wsCloseReason = useUiStore((s) => s.wsCloseReason)
  const wsNextRetryAt = useUiStore((s) => s.wsNextRetryAt)

  if (wsState === 'connected') {
    return null
  }

  const display = getWsConnectionDisplay(wsState, wsCloseReason)
  const isDanger = display.tone === 'danger'

  const handleAction = () => {
    if (display.actionKind === 'relogin') {
      useAuthStore
        .getState()
        .clearOperatorToken('实时连接认证已失效 (4401)，请重新登录。')
      return
    }
    onReconnect()
  }

  return (
    <div
      role={isDanger ? 'alert' : 'status'}
      aria-live={isDanger ? 'assertive' : 'polite'}
      className={cn(
        'border-b px-4 py-2.5 text-xs sm:px-6 lg:px-8',
        isDanger
          ? 'border-status-danger/30 bg-status-danger-bg/85 text-status-danger'
          : 'border-status-warn/30 bg-status-warn-bg/85 text-status-warn',
      )}
    >
      <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium leading-5 text-text-primary">{display.bannerTitle}</p>
            <p className="leading-relaxed text-text-secondary">
              {display.bannerDescription}
              {wsNextRetryAt !== null ? (
                <RetryCountdownText key={wsNextRetryAt} nextRetryAt={wsNextRetryAt} />
              ) : null}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant={isDanger ? 'danger' : 'secondary'}
          size="sm"
          onClick={handleAction}
          className="shrink-0"
        >
          {display.actionKind === 'relogin' ? (
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{display.actionLabel}</span>
        </Button>
      </div>
    </div>
  )
}
