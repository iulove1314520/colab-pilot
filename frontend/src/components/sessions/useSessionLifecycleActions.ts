import * as React from 'react'
import { toast } from 'sonner'
import { useClaimSession, useExtendSession, useStopSession } from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import { formatDateTime, getErrorMessage } from '@/lib/utils'
import type { Session } from '@/types/api'

export interface SessionDeadlineInfo {
  kind: 'claim' | 'stop'
  label: string
  seconds: number | null
}

export function canMutateSession(session: Session | null): boolean {
  return (
    session !== null &&
    session.ownership === 'pilot' &&
    session.status !== 'releasing' &&
    session.status !== 'released' &&
    session.status !== 'unknown'
  )
}

export function getSessionDeadlineCountdown(
  claimBy: string | null,
  stopAt: string | null,
  nowMs: number,
): SessionDeadlineInfo {
  const candidates: Array<{ kind: 'claim' | 'stop'; label: string; ms: number }> = []
  if (claimBy) {
    candidates.push({
      kind: 'claim',
      label: '接管截止',
      ms: new Date(claimBy).getTime(),
    })
  }
  if (stopAt) {
    candidates.push({
      kind: 'stop',
      label: '自动停止',
      ms: new Date(stopAt).getTime(),
    })
  }
  if (candidates.length === 0) {
    return { kind: 'stop', label: '自动停止', seconds: null }
  }
  candidates.sort((a, b) => a.ms - b.ms)
  const earliest = candidates[0]
  return {
    kind: earliest.kind,
    label: earliest.label,
    seconds: Math.max(0, Math.floor((earliest.ms - nowMs) / 1000)),
  }
}

export function useSessionLifecycleActions() {
  const [stopTarget, setStopTarget] = React.useState<Session | null>(null)

  const claimMutation = useClaimSession({
    onSuccess: () => toast.success('已确认接管实例，接管倒计时已清除'),
    onError: (err) => toast.error(getErrorMessage(err) ?? '接管失败'),
  })

  const extendMutation = useExtendSession({
    onSuccess: (updated, vars) => {
      const suffix = updated.stop_at ? `（新自动停止：${formatDateTime(updated.stop_at)}）` : ''
      toast.success(`已延长运行时间 +${vars.minutes} 分钟${suffix}`)
    },
    onError: (err) => toast.error(formatApiError(err, '延长时间失败')),
  })

  const stopMutation = useStopSession({
    onSuccess: () => {
      setStopTarget(null)
      toast.info('实例正在释放中，等待远端确认释放')
    },
    onError: (err) => toast.error(getErrorMessage(err) ?? '停止实例失败'),
  })

  return {
    claimMutation,
    extendMutation,
    stopMutation,
    stopTarget,
    setStopTarget,
  }
}
