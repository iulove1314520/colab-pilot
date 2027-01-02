import * as React from 'react'
import { ChevronLeft, ChevronRight, Timer, TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from '@/components/ui/DataTable'
import { EMPTY_LOGS } from '@/components/ui/logConstants'
import { LogViewer } from '@/components/ui/LogViewer'
import { InlineErrorBanner } from '@/components/ui/StateViews'
import { useTaskAttempts, useTaskLogs } from '@/hooks'
import { formatApiError, formatErrorCode, TASK_STATE_BADGE } from '@/lib/domainLabels'
import { formatCountdown, formatDateTime, formatDurationSeconds } from '@/lib/utils'
import type { AttemptRecord, Page, Task } from '@/types/api'

const ATTEMPTS_LIMIT = 10

interface TaskDiagnosticsBodyProps {
  task: Task
  isTaskInFlight: boolean
}

function formatAllocationResult(att: AttemptRecord): string {
  if (att.allocated_gpu) {
    const vramSuffix = att.vram_mib ? ` (${Math.round(att.vram_mib / 1024)}GB)` : ''
    return `${att.allocated_gpu}${vramSuffix}`
  }
  if (att.observed_count != null) {
    return `已观测分配：${att.observed_count} 次`
  }
  return '--'
}

interface AttemptsTableProps {
  attemptsPage: Page<AttemptRecord> | undefined
  attemptsPageIdx: number
  isLoading: boolean
  isError: boolean
  errorMessage?: string
  isRetrying: boolean
  onRetry: () => void
  onPageChange: (nextIdx: number) => void
}

function AttemptsTable({
  attemptsPage,
  attemptsPageIdx,
  isLoading,
  isError,
  errorMessage,
  isRetrying,
  onRetry,
  onPageChange,
}: AttemptsTableProps) {
  const total = attemptsPage?.total ?? 0
  const items = attemptsPage?.items ?? []
  const totalPages = Math.ceil(total / ATTEMPTS_LIMIT)

  return (
    <div className="overflow-hidden rounded-lg border border-border-subtle bg-bg-inset">
      <div className="flex items-center justify-between border-b border-border-subtle bg-bg-subtle/60 px-3 py-2 text-xs">
        <span className="font-medium text-text-secondary">
          {isError && !attemptsPage ? '各次尝试记录' : `各次尝试记录（共 ${total} 次）`}
        </span>
        {total > ATTEMPTS_LIMIT ? (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label="上一页"
              disabled={attemptsPageIdx === 0}
              onClick={() => onPageChange(Math.max(0, attemptsPageIdx - 1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <span className="mono-num text-caption text-text-tertiary">
              {attemptsPageIdx + 1} / {totalPages}
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label="下一页"
              disabled={(attemptsPageIdx + 1) * ATTEMPTS_LIMIT >= total}
              onClick={() => onPageChange(attemptsPageIdx + 1)}
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>
      {isError ? (
        <div className="p-3">
          <InlineErrorBanner
            title="尝试记录加载失败"
            message={errorMessage}
            onRetry={onRetry}
            isRetrying={isRetrying}
          />
        </div>
      ) : null}
      {items.length === 0 ? (
        isError ? null : (
          <p className="px-3 py-4 text-center text-xs text-text-tertiary">
            {isLoading ? '正在加载尝试记录...' : '暂无尝试记录（旧版本任务可能无完整尝试历史）'}
          </p>
        )
      ) : (
        <DataTable density="compact">
          <DataTableHeader className="bg-transparent">
            <tr>
              <DataTableHead compact>#</DataTableHead>
              <DataTableHead compact>目标 GPU</DataTableHead>
              <DataTableHead compact>状态</DataTableHead>
              <DataTableHead compact>错误原因</DataTableHead>
              <DataTableHead compact>分配结果</DataTableHead>
              <DataTableHead compact align="right">
                开始 / 结束
              </DataTableHead>
            </tr>
          </DataTableHeader>
          <DataTableBody>
            {items.map((att) => (
              <DataTableRow key={att.id}>
                <DataTableCell compact mono className="text-text-secondary">
                  #{att.number}
                </DataTableCell>
                <DataTableCell compact mono className="text-text-primary">
                  {att.gpu}
                </DataTableCell>
                <DataTableCell compact>
                  <Badge tone={TASK_STATE_BADGE[att.status].tone}>
                    {TASK_STATE_BADGE[att.status].label}
                  </Badge>
                </DataTableCell>
                <DataTableCell compact className="text-status-warn">
                  {att.error ? formatErrorCode(att.error) : '--'}
                </DataTableCell>
                <DataTableCell compact mono className="text-text-secondary">
                  {formatAllocationResult(att)}
                </DataTableCell>
                <DataTableCell compact mono align="right" className="text-text-tertiary">
                  {formatDateTime(att.started_at)}
                  {att.finished_at ? ` → ${formatDateTime(att.finished_at)}` : ''}
                </DataTableCell>
              </DataTableRow>
            ))}
          </DataTableBody>
        </DataTable>
      )}
    </div>
  )
}

const TaskDiagnosticsSummary = React.memo(function TaskDiagnosticsSummary({
  task,
  isTaskInFlight,
}: TaskDiagnosticsBodyProps) {
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!isTaskInFlight) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [isTaskInFlight])

  const endTimeMs = task.finished_at ? new Date(task.finished_at).getTime() : nowMs
  const elapsedSeconds = Math.max(
    0,
    Math.floor((endTimeMs - new Date(task.created_at).getTime()) / 1000),
  )
  const nextRetrySeconds =
    isTaskInFlight && task.next_attempt_at
      ? Math.max(0, Math.floor((new Date(task.next_attempt_at).getTime() - nowMs) / 1000))
      : null

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div className="rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
        <div className="text-caption text-text-tertiary">当前申请型号</div>
        <div className="mono-num mt-1 text-base font-semibold text-text-primary">
          {task.current_gpu ? `NVIDIA ${task.current_gpu}` : '--'}
        </div>
      </div>
      <div className="rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
        <div className="text-caption text-text-tertiary">已等待时间</div>
        <div className="mono-num mt-1 text-base font-semibold text-text-primary">
          {formatDurationSeconds(elapsedSeconds)}
        </div>
      </div>
      <div className="rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
        <div className="text-caption text-text-tertiary">尝试次数</div>
        <div className="mono-num mt-1 text-base font-semibold text-text-primary">
          {task.attempts} 次
        </div>
      </div>
      <div className="rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
        <div className="text-caption text-text-tertiary">下次重试倒计时</div>
        <div className="mono-num mt-1 flex items-center gap-1.5 text-base font-semibold text-accent-text">
          <Timer className="h-4 w-4" aria-hidden="true" />
          {nextRetrySeconds !== null ? formatCountdown(nextRetrySeconds) : '--'}
        </div>
      </div>
    </div>
  )
})

export function TaskDiagnosticsBody({ task, isTaskInFlight }: TaskDiagnosticsBodyProps) {
  const [attemptsPageIdx, setAttemptsPageIdx] = React.useState(0)

  const pollInterval = isTaskInFlight ? undefined : false

  const {
    data: taskLogsPage,
    isLoading: taskLogsLoading,
    isError: taskLogsError,
    error: taskLogsErr,
    refetch: refetchTaskLogs,
    isFetching: taskLogsFetching,
  } = useTaskLogs(task.id, {
    refetchInterval: pollInterval,
  })

  const {
    data: attemptsPage,
    isLoading: attemptsLoading,
    isError: attemptsError,
    error: attemptsErr,
    refetch: refetchAttempts,
    isFetching: attemptsFetching,
  } = useTaskAttempts(
    task.id,
    {
      limit: ATTEMPTS_LIMIT,
      offset: attemptsPageIdx * ATTEMPTS_LIMIT,
    },
    {
      refetchInterval: pollInterval,
    },
  )

  return (
    <div className="space-y-4">
      <TaskDiagnosticsSummary task={task} isTaskInFlight={isTaskInFlight} />

      {task.error ? (
        <Callout tone="warn" icon={<TriangleAlert className="h-3.5 w-3.5" />}>
          <span className="font-medium">最近一次错误：</span>
          <span>{formatErrorCode(task.error)}</span>
        </Callout>
      ) : null}

      <LogViewer
        logs={taskLogsPage?.items ?? EMPTY_LOGS}
        title={isTaskInFlight ? '调度器实时日志' : '调度器任务日志'}
        maxHeightClass="max-h-52"
        isLoading={taskLogsLoading}
        isError={taskLogsError}
        errorMessage={
          taskLogsError ? formatApiError(taskLogsErr, '无法加载调度器日志，请重试') : undefined
        }
        onRetry={() => void refetchTaskLogs()}
        isRetrying={taskLogsFetching}
      />

      <AttemptsTable
        attemptsPage={attemptsPage}
        attemptsPageIdx={attemptsPageIdx}
        isLoading={attemptsLoading}
        isError={attemptsError}
        errorMessage={
          attemptsError ? formatApiError(attemptsErr, '无法加载尝试记录，请重试') : undefined
        }
        isRetrying={attemptsFetching}
        onRetry={() => void refetchAttempts()}
        onPageChange={setAttemptsPageIdx}
      />
    </div>
  )
}
