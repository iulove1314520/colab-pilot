import * as React from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'

function formatClaimDeadlineSuffix(claimBy: string | null | undefined, nowMs: number): string {
  if (!claimBy) return ''
  const targetMs = new Date(claimBy).getTime()
  if (Number.isNaN(targetMs)) return ''
  const remainingMs = targetMs - nowMs
  if (remainingMs <= 0) {
    return '（接管窗口已过期，如接管失败请重新申请实例）'
  }
  if (remainingMs < 60_000) {
    return '（剩余接管时间不足 1 分钟）'
  }
  const minutes = Math.ceil(remainingMs / 60_000)
  return `（剩余接管时间 ${minutes} 分钟）`
}

export interface UnclaimedSessionBannerProps {
  claimBy: string | null | undefined
  isClaiming: boolean
  isDeploying: boolean
  onClaim: () => void
}

export function UnclaimedSessionBanner({
  claimBy,
  isClaiming,
  isDeploying,
  onClaim,
}: UnclaimedSessionBannerProps) {
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!claimBy) return
    const id = setInterval(() => setNowMs(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [claimBy])

  const deadlineSuffix = formatClaimDeadlineSuffix(claimBy, nowMs)

  return (
    <Callout
      tone="warn"
      role="status"
      icon={<TriangleAlert className="h-3.5 w-3.5" />}
      action={
        <Button
          variant="outline"
          size="sm"
          loading={isClaiming}
          disabled={isDeploying}
          onClick={onClaim}
          className="shrink-0 border-status-warn/40 text-status-warn hover:bg-status-warn/15"
        >
          立即接管
        </Button>
      }
    >
      <span>当前实例处于待接管状态，需先接管后才能部署{deadlineSuffix}</span>
    </Callout>
  )
}
