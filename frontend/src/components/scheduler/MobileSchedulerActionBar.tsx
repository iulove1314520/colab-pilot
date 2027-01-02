import { Play, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { validatePolicy } from '@/lib/policyValidation'
import type { Policy } from '@/types/api'

interface MobileSchedulerActionBarProps {
  policy: Policy
  activeAccountId: string
  hasTemplateIssue: boolean
  isTaskInFlight: boolean
  isPreflighting: boolean
  isStarting: boolean
  onPreflight: () => void
  onStart: () => void
}

export function MobileSchedulerActionBar({
  policy,
  activeAccountId,
  hasTemplateIssue,
  isTaskInFlight,
  isPreflighting,
  isStarting,
  onPreflight,
  onStart,
}: MobileSchedulerActionBarProps) {
  const { priority } = policy
  const gpuCount = priority.length
  const gpuSummary =
    gpuCount === 0
      ? '未选择 GPU'
      : `已选 ${gpuCount} 个 GPU · ${priority.map((c) => c.gpu).join(' → ')}`
  const isPolicyValid = validatePolicy(policy).valid
  const preflightDisabled = gpuCount === 0 || !activeAccountId || hasTemplateIssue || !isPolicyValid
  const startDisabled = isTaskInFlight || preflightDisabled
  const startAriaLabel = isTaskInFlight ? '调度进行中' : '开始自动调度申请 GPU'

  return (
    <div
      data-testid="mobile-scheduler-action-bar"
      className="fixed inset-x-0 bottom-[calc(54px+env(safe-area-inset-bottom,0px))] z-30 border-t border-border-default bg-bg-surface/95 px-3.5 py-2 backdrop-blur-md lg:hidden"
    >
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2">
        <div
          data-testid="mobile-scheduler-gpu-summary"
          className="mono-num min-w-0 flex-1 truncate text-caption font-medium text-text-secondary"
        >
          {gpuSummary}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={preflightDisabled}
            loading={isPreflighting}
            onClick={onPreflight}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            预检调度
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            aria-label={startAriaLabel}
            disabled={startDisabled}
            loading={isStarting}
            onClick={onStart}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            {isTaskInFlight ? (
              '调度进行中'
            ) : (
              <>
                <span className="sm:hidden">开始调度</span>
                <span className="hidden sm:inline">开始自动调度申请 GPU</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}
