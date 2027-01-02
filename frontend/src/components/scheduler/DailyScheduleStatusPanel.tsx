import { Info, X } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Panel, PanelBody } from '@/components/ui/Card'
import { Switch } from '@/components/ui/Switch'
import { formatErrorCode } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import type { AutoSchedule } from '@/types/api'
import {
  formatPrefillBannerText,
  formatTimeInTimezone,
  formatWindowRange,
  getOutcomeDisplay,
  type DailySchedulePrefill,
} from './dailyScheduleUtils'

interface DailyScheduleStatusPanelProps {
  schedule: AutoSchedule
  enabled: boolean
  activePrefill: DailySchedulePrefill | null
  onToggleEnabled: (checked: boolean) => void
  onDismissPrefill: () => void
  onResetToServer: () => void
}

function getStatusIndicator(schedule: AutoSchedule): {
  label: string
  dotClass: string
  subtext: string | null
} {
  if (!schedule.enabled) {
    return {
      label: '已停用',
      dotClass: 'bg-text-tertiary',
      subtext: '开启右上角开关并保存后生效',
    }
  }
  if (schedule.active_now) {
    return {
      label: '窗口生效中',
      dotClass: 'bg-status-active animate-pulse',
      subtext: formatWindowRange(
        schedule.current_window_start,
        schedule.current_window_end,
        schedule.timezone,
      ),
    }
  }
  return {
    label: '等待窗口',
    dotClass: 'bg-status-warn',
    subtext: `${schedule.start_time} - ${schedule.end_time} (${schedule.timezone})`,
  }
}

export function DailyScheduleStatusPanel({
  schedule,
  enabled,
  activePrefill,
  onToggleEnabled,
  onDismissPrefill,
  onResetToServer,
}: DailyScheduleStatusPanelProps) {
  const status = getStatusIndicator(schedule)
  const outcome = getOutcomeDisplay(schedule.last_outcome)
  const nextWindowText = formatWindowRange(
    schedule.next_window_start,
    schedule.next_window_end,
    schedule.timezone,
  )
  const lastTriggeredText = schedule.last_triggered_at
    ? formatTimeInTimezone(schedule.last_triggered_at, schedule.timezone)
    : null

  return (
    <Panel>
      <PanelBody className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-body-sm font-semibold tracking-[-0.01em] text-text-primary">
              每日定时调度窗口
            </h2>
            <p className="mt-0.5 text-xs text-text-tertiary">
              在设定的低峰时间窗口内自动触发 GPU 申请队列
            </p>
          </div>
          <label
            htmlFor="daily-schedule-enabled"
            className="inline-flex shrink-0 cursor-pointer items-center gap-2.5 select-none"
          >
            <span
              className={cn(
                'text-xs font-medium',
                enabled ? 'text-accent-text' : 'text-text-tertiary',
              )}
            >
              {enabled ? '已启用' : '已停用'}
            </span>
            <Switch
              id="daily-schedule-enabled"
              aria-label="启用每日自动定时调度"
              checked={enabled}
              onCheckedChange={onToggleEnabled}
            />
          </label>
        </div>

        {activePrefill ? (
          <div
            role="status"
            aria-label="热力图预填提示"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-accent-border bg-accent-muted px-3.5 py-2.5 text-xs text-text-primary"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Info className="h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />
              <span className="leading-relaxed">
                {formatPrefillBannerText(activePrefill)}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onResetToServer}
                className="cursor-pointer text-xs font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover"
              >
                重置
              </button>
              <button
                type="button"
                aria-label="关闭预填提示"
                onClick={onDismissPrefill}
                className="cursor-pointer rounded p-0.5 text-text-tertiary transition-colors hover:bg-bg-subtle hover:text-text-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 pt-0.5 sm:grid-cols-3">
          <div className="rounded-lg border border-border-subtle bg-bg-inset/70 px-3.5 py-2.5">
            <div className="mb-1 text-caption text-text-tertiary">当前状态</div>
            <div className="flex items-center gap-1.5 text-sm font-medium text-text-primary tabular-nums">
              <span
                className={cn('h-2 w-2 shrink-0 rounded-full', status.dotClass)}
                aria-hidden="true"
              />
              <span>{status.label}</span>
            </div>
            {status.subtext ? (
              <div className="mt-1 truncate text-caption text-text-tertiary mono-num">
                {status.subtext}
              </div>
            ) : null}
          </div>

          <div className="rounded-lg border border-border-subtle bg-bg-inset/70 px-3.5 py-2.5">
            <div className="mb-1 text-caption text-text-tertiary">下次窗口</div>
            <div className="text-sm font-medium text-text-primary mono-num">
              {nextWindowText}
            </div>
            <div className="mt-1 truncate text-caption text-text-tertiary">
              时区：{schedule.timezone}
            </div>
          </div>

          <div className="rounded-lg border border-border-subtle bg-bg-inset/70 px-3.5 py-2.5">
            <div className="mb-1 text-caption text-text-tertiary">上次结果</div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={outcome.tone}>{outcome.label}</Badge>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-text-tertiary mono-num">
              {lastTriggeredText ? <span>{lastTriggeredText}</span> : null}
              {schedule.last_task_id ? <span>任务 {schedule.last_task_id}</span> : null}
              {schedule.last_error ? (
                <span className="text-status-danger">
                  错误：{formatErrorCode(schedule.last_error)}
                </span>
              ) : null}
              {!lastTriggeredText && !schedule.last_task_id && !schedule.last_error ? (
                <span>尚无触发历史</span>
              ) : null}
            </div>
          </div>
        </div>
      </PanelBody>
    </Panel>
  )
}
