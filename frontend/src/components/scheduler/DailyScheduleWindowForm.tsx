import * as React from 'react'
import { Moon } from 'lucide-react'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { cn } from '@/lib/utils'
import {
  buildTimezoneOptions,
  getBrowserTimezone,
  isOvernightWindow,
  ISO_WEEKDAYS,
  type DailyScheduleValidationResult,
} from './dailyScheduleUtils'

interface DailyScheduleWindowFormProps {
  timezone: string
  startTime: string
  endTime: string
  weekdays: number[]
  validation: DailyScheduleValidationResult
  showErrors: boolean
  onTimezoneChange: (value: string) => void
  onStartTimeChange: (value: string) => void
  onEndTimeChange: (value: string) => void
  onToggleWeekday: (isoDay: number) => void
}

export function DailyScheduleWindowForm({
  timezone,
  startTime,
  endTime,
  weekdays,
  validation,
  showErrors,
  onTimezoneChange,
  onStartTimeChange,
  onEndTimeChange,
  onToggleWeekday,
}: DailyScheduleWindowFormProps) {
  const browserTimezone = React.useMemo(() => getBrowserTimezone(), [])
  const timezoneOptions = React.useMemo(
    () => buildTimezoneOptions([timezone, browserTimezone]),
    [timezone, browserTimezone],
  )

  const overnight = isOvernightWindow(startTime, endTime)
  const hasStartEndError = Boolean(validation.startEndError) && (showErrors || startTime === endTime)
  const hasWeekdaysError = Boolean(validation.weekdaysError) && (showErrors || weekdays.length === 0)

  return (
    <Panel>
      <PanelHeader
        title="时间窗口与生效日期"
        description="配置调度器每日自动唤醒并尝试申请 GPU 的时间范围"
      />
      <PanelBody className="space-y-4">
        <div>
          <Label htmlFor="daily-timezone">时区</Label>
          <SelectField
            id="daily-timezone"
            value={timezone}
            onChange={(e) => onTimezoneChange(e.target.value)}
          >
            {timezoneOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </SelectField>
          {showErrors && validation.timezoneError ? (
            <p role="alert" className="mt-1.5 text-xs text-status-danger">
              {validation.timezoneError}
            </p>
          ) : null}
        </div>

        <div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="daily-start-time">开始时间</Label>
              <Input
                id="daily-start-time"
                type="time"
                className="mono-num"
                value={startTime}
                aria-invalid={hasStartEndError}
                onChange={(e) => onStartTimeChange(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="daily-end-time">结束时间</Label>
              <Input
                id="daily-end-time"
                type="time"
                className="mono-num"
                value={endTime}
                aria-invalid={hasStartEndError}
                onChange={(e) => onEndTimeChange(e.target.value)}
              />
            </div>
          </div>

          {hasStartEndError ? (
            <p role="alert" className="mt-1.5 text-xs text-status-danger">
              {validation.startEndError}
            </p>
          ) : overnight ? (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-accent-border bg-accent-muted px-2.5 py-1 text-caption font-medium text-accent-text">
              <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                跨午夜窗口：结束时间将自动顺延至次日 {endTime} ({timezone})
              </span>
            </div>
          ) : (
            <p className="mt-1.5 text-caption text-text-tertiary">
              支持跨午夜窗口（当结束时间早于开始时间时自动延续至次日）
            </p>
          )}
        </div>

        <div>
          <span className="mb-2 block text-xs font-medium text-text-secondary">生效日期</span>
          <div role="group" aria-label="生效日期选择" className="flex flex-wrap gap-2">
            {ISO_WEEKDAYS.map((day) => {
              const selected = weekdays.includes(day.iso)
              return (
                <button
                  key={day.iso}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onToggleWeekday(day.iso)}
                  className={cn(
                    'cursor-pointer rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors',
                    selected
                      ? 'border-accent bg-accent text-white shadow-xs'
                      : 'border-border-default bg-bg-inset text-text-secondary hover:border-border-strong hover:text-text-primary',
                  )}
                >
                  {day.label}
                </button>
              )
            })}
          </div>
          {hasWeekdaysError ? (
            <p role="alert" className="mt-1.5 text-xs text-status-danger">
              {validation.weekdaysError}
            </p>
          ) : null}
        </div>
      </PanelBody>
    </Panel>
  )
}
