import { RefreshCw, Wifi, WifiOff } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Tooltip } from '@/components/ui/Tooltip'
import { useRealtimeControls } from '@/hooks'
import { getWsConnectionDisplay } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/uiStore'

export function HeaderConnectionStatus() {
  const wsState = useUiStore((s) => s.wsState)
  const wsCloseReason = useUiStore((s) => s.wsCloseReason)
  const { reconnect: reconnectRealtime } = useRealtimeControls()

  const wsDisplay = getWsConnectionDisplay(wsState, wsCloseReason)
  const ConnIcon = wsState === 'connected' || wsState === 'reconnecting' ? Wifi : WifiOff

  if (wsState === 'connected') {
    return (
      <Badge tone={wsDisplay.tone} dot>
        <ConnIcon className="hidden h-3 w-3 sm:inline" aria-hidden="true" />
        <span className="hidden sm:inline">{wsDisplay.headerLabel}</span>
        <span className="sm:hidden">{wsDisplay.compactLabel}</span>
      </Badge>
    )
  }

  return (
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
  )
}
