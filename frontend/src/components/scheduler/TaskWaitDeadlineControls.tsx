import * as React from 'react'
import { Clock } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import type { TaskState } from '@/types/api'
import { detectBrowserTimezone } from './dailyScheduleUtils'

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

interface TaskWaitDeadlineControlsProps {
  taskId: string
  taskStatus: TaskState
  isTaskInFlight: boolean
  isAdjustingWait: boolean
  adjustWaitError: string | null
  onClearAdjustWaitError?: () => void
  onAdjustWait?: (
    id: string,
    value: string,
    timezone?: string,
    onSuccess?: () => void,
  ) => void
}

export function TaskWaitDeadlineControls({
  taskId,
  taskStatus,
  isTaskInFlight,
  isAdjustingWait,
  adjustWaitError,
  onClearAdjustWaitError,
  onAdjustWait,
}: TaskWaitDeadlineControlsProps) {
  const [customWaitInput, setCustomWaitInput] = React.useState('')
  const [localWaitError, setLocalWaitError] = React.useState<string | null>(null)
  const [pendingWaitValue, setPendingWaitValue] = React.useState<string | null>(null)

  const showWaitControls =
    isTaskInFlight &&
    (ADJUSTABLE_WAIT_STATES.has(taskStatus) || WAIT_LOCKED_STATES.has(taskStatus))

  if (!showWaitControls) return null

  const isWaitLocked = WAIT_LOCKED_STATES.has(taskStatus)
  const waitControlsDisabled = isWaitLocked || isAdjustingWait || !onAdjustWait
  const isCustomWaitLoading =
    isAdjustingWait &&
    pendingWaitValue !== null &&
    pendingWaitValue !== '1h' &&
    pendingWaitValue !== '3h'

  const submitWaitAdjustment = (value: string, clearCustomOnSuccess: boolean) => {
    if (waitControlsDisabled || !onAdjustWait) return
    setLocalWaitError(null)
    onClearAdjustWaitError?.()
    setPendingWaitValue(value)
    const tz = WAIT_CLOCK_RE.test(value) ? detectBrowserTimezone() : undefined
    onAdjustWait(taskId, value, tz, () => {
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
    <div className="space-y-2 rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
          <Clock className="h-3.5 w-3.5 text-accent-text" aria-hidden="true" />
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
              loading={isCustomWaitLoading}
            >
              更新截止
            </Button>
          </form>
        </div>
      </div>
      {isWaitLocked ? (
        <p className="text-caption text-text-tertiary">
          任务正在申请或状态对账中，暂不可调整排队截止时间。
        </p>
      ) : null}
      {displayedWaitError ? (
        <p role="alert" className="text-caption text-status-danger">
          {displayedWaitError}
        </p>
      ) : null}
    </div>
  )
}
