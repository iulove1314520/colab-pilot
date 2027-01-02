import * as React from 'react'
import { TriangleAlert } from 'lucide-react'
import { getSessionDeadlineCountdown } from '@/components/sessions/useSessionLifecycleActions'
import { Callout } from '@/components/ui/Callout'
import { formatCountdown } from '@/lib/utils'

const METRICS_STALE_SECONDS = 60

function isMetricsStale(sampledAt: string | null | undefined, nowMs: number): boolean {
  if (!sampledAt) return false
  return Math.floor((nowMs - new Date(sampledAt).getTime()) / 1000) > METRICS_STALE_SECONDS
}

interface SessionDeadlineCountdownProps {
  claimBy: string | null
  stopAt: string | null
}

export const SessionDeadlineCountdown = React.memo(function SessionDeadlineCountdown({
  claimBy,
  stopAt,
}: SessionDeadlineCountdownProps) {
  const hasDeadline = Boolean(claimBy || stopAt)
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!hasDeadline) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [hasDeadline])

  const deadline = getSessionDeadlineCountdown(claimBy, stopAt, nowMs)
  return (
    <>
      {deadline.seconds !== null
        ? `${deadline.label} ${formatCountdown(deadline.seconds)}`
        : '--'}
    </>
  )
})

interface MetricsStaleBannerProps {
  isError: boolean
  sampledAt: string | null | undefined
}

export const MetricsStaleBanner = React.memo(function MetricsStaleBanner({
  isError,
  sampledAt,
}: MetricsStaleBannerProps) {
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (isError || !sampledAt) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [isError, sampledAt])

  if (!isError && !isMetricsStale(sampledAt, nowMs)) return null

  return (
    <Callout tone="warn" role="status" icon={<TriangleAlert className="h-3.5 w-3.5" />}>
      <span>
        {isError
          ? '监控刷新失败，以下读数为历史快照（已过期，非实时值）。'
          : `以下读数为历史快照（采样时间已超过 ${METRICS_STALE_SECONDS} 秒，非实时值）。`}
      </span>
    </Callout>
  )
})
