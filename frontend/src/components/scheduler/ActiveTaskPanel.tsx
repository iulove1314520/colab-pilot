import * as React from 'react'
import { Clock, Pause, Play, Square } from 'lucide-react'
import { TaskDiagnosticsBody } from '@/components/scheduler/TaskDiagnosticsBody'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Input'
import { TASK_STATE_BADGE } from '@/lib/domainLabels'
import type { Task, TaskState } from '@/types/api'

const ADJUSTABLE_WAIT_STATES: ReadonlySet<TaskState> = new Set([
  'queued',
  'waiting',
  'paused',
])
const WAIT_LOCKED_STATES: ReadonlySet<TaskState> = new Set([
  'requesting',
  'reconciling',
])
const WAIT_CLOCK_RE = /^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]$/
const WAIT_DURATION_RE = /^([0-9]{1,8})(h|m)$/i

function isValidWaitInput(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (WAIT_CLOCK_RE.test(trimmed)) return true
  const match = WAIT_DURATION_RE.exec(trimmed)
  return Boolean(match && Number(match[1]) > 0)
}

function getBrowserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

interface ActiveTaskPanelProps {
  task: Task
  isTaskInFlight: boolean
  isPausing: boolean
  isResuming: boolean
  isCancelling: boolean
  isAdjustingWait?: boolean
  adjustWaitError?: string | null
  onClearAdjustWaitError?: () => void
  onPause: (id: string) => void
  onResume: (id: string) => void
  onCancel: (id: string, onSuccess: () => void) => void
  onAdjustWait?: (
    id: string,
    value: string,
    timezone?: string,
    onSuccess?: () => void,
  ) => void
}

export function ActiveTaskPanel({
  task,
  isTaskInFlight,
  isPausing,
  isResuming,
  isCancelling,
  isAdjustingWait = false,
  adjustWaitError = null,
  onClearAdjustWaitError,
  onPause,
  onResume,
  onCancel,
  onAdjustWait,
}: ActiveTaskPanelProps) {
  const [cancelConfirmOpen, setCancelConfirmOpen] = React.useState(false)
  const [customWaitInput, setCustomWaitInput] = React.useState('')
  const [localWaitError, setLocalWaitError] = React.useState<string | null>(null)
  const [pendingWaitValue, setPendingWaitValue] = React.useState<string | null>(null)

  const showWaitControls =
    isTaskInFlight &&
    (ADJUSTABLE_WAIT_STATES.has(task.status) || WAIT_LOCKED_STATES.has(task.status))
  const isWaitLocked = WAIT_LOCKED_STATES.has(task.status)
  const waitControlsDisabled = isWaitLocked || isAdjustingWait || !onAdjustWait

  const submitWaitAdjustment = (value: string, clearCustomOnSuccess: boolean) => {
    if (waitControlsDisabled || !onAdjustWait) return
    setLocalWaitError(null)
    onClearAdjustWaitError?.()
    setPendingWaitValue(value)
    const tz = WAIT_CLOCK_RE.test(value) ? getBrowserTimezone() : undefined
    onAdjustWait(task.id, value, tz, () => {
      if (clearCustomOnSuccess) {
        setCustomWaitInput('')
      }
    })
  }

  const handleCustomWaitSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (waitControlsDisabled) return
    const trimmed = customWaitInput.trim()
    if (!isValidWaitInput(trimmed)) {
      setLocalWaitError('请输入有效时长或时刻（例如 30m、2h 或 21:30）')
      return
    }
    submitWaitAdjustment(trimmed, true)
  }

  const displayedWaitError = localWaitError ?? adjustWaitError

  return (
    <>
      <Panel className="border-accent-border">
        <PanelHeader
          title={
            <div className="flex flex-wrap items-center gap-2">
              <span>{isTaskInFlight ? '当前调度任务' : '最近一次调度任务'}</span>
              <span className="mono-num text-xs font-normal text-text-tertiary">
                {task.id}
              </span>
              <Badge
                tone={TASK_STATE_BADGE[task.status].tone}
                dot
                pulse={
                  task.status === 'requesting' ||
                  task.status === 'waiting' ||
                  task.status === 'reconciling'
                }
              >
                {TASK_STATE_BADGE[task.status].label}
              </Badge>
            </div>
          }
          description={`顺位：${task.policy.priority.map((c) => c.gpu).join(' -> ')}`}
          action={
            isTaskInFlight ? (
              <div className="flex items-center gap-2">
                {task.status === 'paused' ? (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={isResuming}
                    onClick={() => onResume(task.id)}
                  >
                    <Play className="h-3.5 w-3.5" />
                    恢复
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={task.status === 'reconciling'}
                    loading={isPausing}
                    onClick={() => onPause(task.id)}
                  >
                    <Pause className="h-3.5 w-3.5" />
                    暂停
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="sm"
                  disabled={task.status === 'reconciling'}
                  onClick={() => setCancelConfirmOpen(true)}
                >
                  <Square className="h-3 w-3" />
                  取消
                </Button>
              </div>
            ) : null
          }
        />
        <PanelBody className="space-y-4">
          {showWaitControls ? (
            <div className="space-y-2 rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
                  <Clock className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  <span>调整排队截止时间</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-label="延长排队 1 小时"
                    disabled={waitControlsDisabled}
                    loading={isAdjustingWait && pendingWaitValue === '1h'}
                    onClick={() => submitWaitAdjustment('1h', false)}
                  >
                    +1h
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-label="延长排队 3 小时"
                    disabled={waitControlsDisabled}
                    loading={isAdjustingWait && pendingWaitValue === '3h'}
                    onClick={() => submitWaitAdjustment('3h', false)}
                  >
                    +3h
                  </Button>
                  <form
                    onSubmit={handleCustomWaitSubmit}
                    className="flex flex-wrap items-center gap-1.5"
                    noValidate
                  >
                    <Input
                      type="text"
                      aria-label="自定义排队截止时间或延长时长"
                      placeholder="30m / 2h / 21:30"
                      value={customWaitInput}
                      disabled={waitControlsDisabled}
                      onChange={(e) => {
                        setCustomWaitInput(e.target.value)
                        if (localWaitError) setLocalWaitError(null)
                        if (adjustWaitError) onClearAdjustWaitError?.()
                      }}
                      className="h-7 w-36 px-2 py-1 text-xs mono-num"
                    />
                    <Button
                      type="submit"
                      variant="secondary"
                      size="sm"
                      disabled={waitControlsDisabled}
                      loading={
                        isAdjustingWait &&
                        pendingWaitValue !== null &&
                        pendingWaitValue !== '1h' &&
                        pendingWaitValue !== '3h'
                      }
                    >
                      更新截止
                    </Button>
                  </form>
                </div>
              </div>
              {isWaitLocked ? (
                <p className="text-[11px] text-text-tertiary">
                  任务正在申请或状态对账中，暂不可调整排队截止时间。
                </p>
              ) : null}
              {displayedWaitError ? (
                <p role="alert" className="text-[11px] text-status-danger">
                  {displayedWaitError}
                </p>
              ) : null}
            </div>
          ) : null}

          <TaskDiagnosticsBody task={task} isTaskInFlight={isTaskInFlight} />
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="取消当前 GPU 调度任务"
        description="取消后将停止后续重试；若此时有在途请求，任务可能短时进入状态对账中。"
        confirmLabel="确认取消"
        destructive
        loading={isCancelling}
        onConfirm={() => {
          onCancel(task.id, () => setCancelConfirmOpen(false))
        }}
      />
    </>
  )
}
