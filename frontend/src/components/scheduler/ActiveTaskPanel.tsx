import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Square,
  Timer,
} from 'lucide-react'
import { api, queryKeys } from '@/api/endpoints'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { LogViewer } from '@/components/ui/LogViewer'
import { TASK_STATE_BADGE } from '@/lib/domainLabels'
import { formatCountdown, formatDateTime, formatDurationSeconds } from '@/lib/utils'
import type { Task } from '@/types/api'

const ATTEMPTS_LIMIT = 10

interface ActiveTaskPanelProps {
  task: Task
  isTaskInFlight: boolean
  isPausing: boolean
  isResuming: boolean
  isCancelling: boolean
  onPause: (id: string) => void
  onResume: (id: string) => void
  onCancel: (id: string, onSuccess: () => void) => void
}

export function ActiveTaskPanel({
  task,
  isTaskInFlight,
  isPausing,
  isResuming,
  isCancelling,
  onPause,
  onResume,
  onCancel,
}: ActiveTaskPanelProps) {
  const [cancelConfirmOpen, setCancelConfirmOpen] = React.useState(false)
  const [attemptsPageIdx, setAttemptsPageIdx] = React.useState(0)
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const { data: taskLogsPage } = useQuery({
    queryKey: queryKeys.taskLogs(task.id),
    queryFn: () => api.getTaskLogs(task.id),
    refetchInterval: 4000,
  })

  const { data: attemptsPage } = useQuery({
    queryKey: queryKeys.taskAttempts(
      task.id,
      ATTEMPTS_LIMIT,
      attemptsPageIdx * ATTEMPTS_LIMIT,
    ),
    queryFn: () =>
      api.getTaskAttempts(task.id, ATTEMPTS_LIMIT, attemptsPageIdx * ATTEMPTS_LIMIT),
    refetchInterval: 4000,
  })

  const elapsedSeconds = Math.max(
    0,
    Math.floor(
      ((task.finished_at ? new Date(task.finished_at).getTime() : nowMs) -
        new Date(task.created_at).getTime()) /
        1000,
    ),
  )
  const nextRetrySeconds =
    isTaskInFlight && task.next_attempt_at
      ? Math.max(0, Math.floor((new Date(task.next_attempt_at).getTime() - nowMs) / 1000))
      : null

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
                {task.status}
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
                    disabled={task.status !== 'paused'}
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
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
              <div className="text-[11px] text-text-tertiary">当前申请型号</div>
              <div className="mono-num mt-1 text-base font-semibold text-text-primary">
                {task.current_gpu ? `NVIDIA ${task.current_gpu}` : '--'}
              </div>
            </div>
            <div className="rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
              <div className="text-[11px] text-text-tertiary">已等待时间</div>
              <div className="mono-num mt-1 text-base font-semibold text-text-primary">
                {formatDurationSeconds(elapsedSeconds)}
              </div>
            </div>
            <div className="rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
              <div className="text-[11px] text-text-tertiary">尝试次数</div>
              <div className="mono-num mt-1 text-base font-semibold text-text-primary">
                {task.attempts} 次
              </div>
            </div>
            <div className="rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2.5">
              <div className="text-[11px] text-text-tertiary">下次重试倒计时</div>
              <div className="mono-num mt-1 flex items-center gap-1.5 text-base font-semibold text-accent">
                <Timer className="h-4 w-4" />
                {nextRetrySeconds !== null ? formatCountdown(nextRetrySeconds) : '--'}
              </div>
            </div>
          </div>

          {task.error ? (
            <div className="flex items-start gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <span className="font-medium">最近一次错误 ({task.error.code})：</span>
                <span className="font-mono">{task.error.message}</span>
              </div>
            </div>
          ) : null}

          <LogViewer
            logs={taskLogsPage?.items ?? []}
            title="调度器实时日志"
            maxHeightClass="max-h-52"
          />

          {/* Paginated Dispatch Attempts (GET /api/v1/scheduler/tasks/{id}/attempts) */}
          <div className="rounded-lg border border-border-subtle bg-bg-inset overflow-hidden">
            <div className="flex items-center justify-between border-b border-border-subtle bg-bg-subtle/60 px-3 py-2 text-xs">
              <span className="font-medium text-text-secondary">
                各次尝试记录 (Attempts · {attemptsPage?.total ?? 0})
              </span>
              {(attemptsPage?.total ?? 0) > ATTEMPTS_LIMIT ? (
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={attemptsPageIdx === 0}
                    onClick={() => setAttemptsPageIdx((p) => Math.max(0, p - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                  <span className="mono-num text-[11px] text-text-tertiary">
                    {attemptsPageIdx + 1} /{' '}
                    {Math.ceil((attemptsPage?.total ?? 0) / ATTEMPTS_LIMIT)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={
                      (attemptsPageIdx + 1) * ATTEMPTS_LIMIT >= (attemptsPage?.total ?? 0)
                    }
                    onClick={() => setAttemptsPageIdx((p) => p + 1)}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ) : null}
            </div>
            {(attemptsPage?.items ?? []).length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-text-tertiary">
                暂无尝试记录（旧版本任务可能无完整尝试历史）
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-border-subtle text-text-tertiary">
                    <tr>
                      <th className="px-3 py-2 font-medium">#</th>
                      <th className="px-3 py-2 font-medium">目标 GPU</th>
                      <th className="px-3 py-2 font-medium">状态</th>
                      <th className="px-3 py-2 font-medium">错误码</th>
                      <th className="px-3 py-2 font-medium">分配结果</th>
                      <th className="px-3 py-2 font-medium text-right">开始 / 结束</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {(attemptsPage?.items ?? []).map((att) => (
                      <tr key={att.id}>
                        <td className="mono-num px-3 py-2 text-text-secondary">
                          #{att.number}
                        </td>
                        <td className="mono-num px-3 py-2 text-text-primary">{att.gpu}</td>
                        <td className="px-3 py-2">
                          <Badge
                            tone={
                              att.status === 'succeeded'
                                ? 'active'
                                : att.status === 'failed'
                                  ? 'danger'
                                  : 'neutral'
                            }
                          >
                            {att.status}
                          </Badge>
                        </td>
                        <td className="mono-num px-3 py-2 text-status-warn">
                          {att.error ?? '--'}
                        </td>
                        <td className="mono-num px-3 py-2 text-text-secondary">
                          {att.allocated_gpu
                            ? `${att.allocated_gpu}${att.vram_mib ? ` (${Math.round(att.vram_mib / 1024)}GB)` : ''}`
                            : att.observed_count != null
                              ? `observed: ${att.observed_count}`
                              : '--'}
                        </td>
                        <td className="mono-num px-3 py-2 text-right text-text-tertiary">
                          {formatDateTime(att.started_at)}
                          {att.finished_at ? ` → ${formatDateTime(att.finished_at)}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="取消当前 GPU 调度任务"
        description="取消后将停止后续重试；若此时有在途请求，任务可能短时进入 reconciling 对账状态。"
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
