import { CircleCheck, Power, RefreshCw } from 'lucide-react'
import { SessionExtendControl } from '@/components/sessions/SessionExtendControl'
import { Button } from '@/components/ui/Button'
import type { Session } from '@/types/api'

export interface SessionActionToolbarProps {
  session: Session
  canMutate: boolean
  isRefreshing: boolean
  isClaiming: boolean
  isExtending: boolean
  onRefresh: () => void
  onClaim: () => void
  onExtend: (minutes: number) => void
  onRequestStop: () => void
}

export function SessionActionToolbar({
  session,
  canMutate,
  isRefreshing,
  isClaiming,
  isExtending,
  onRefresh,
  onClaim,
  onExtend,
  onRequestStop,
}: SessionActionToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label="实例操作工具栏"
      className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border-subtle bg-bg-subtle/40 px-4 py-2.5"
    >
      <Button
        variant="ghost"
        size="sm"
        className="min-h-[36px] sm:min-h-0"
        loading={isRefreshing}
        onClick={onRefresh}
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        刷新监控
      </Button>

      {canMutate ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {session.status === 'unclaimed' ? (
              <Button
                variant="primary"
                size="sm"
                className="min-h-[36px] sm:min-h-0"
                loading={isClaiming}
                onClick={onClaim}
              >
                <CircleCheck className="h-3.5 w-3.5" aria-hidden="true" />
                确认接管
              </Button>
            ) : null}
            <SessionExtendControl
              mode="popover"
              align="start"
              isPending={isExtending}
              onExtend={onExtend}
            />
          </div>

          <Button
            variant="danger"
            size="sm"
            className="min-h-[36px] sm:min-h-0"
            onClick={onRequestStop}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            停止实例
          </Button>
        </>
      ) : null}
    </div>
  )
}
