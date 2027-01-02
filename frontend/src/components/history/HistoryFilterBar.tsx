import * as React from 'react'
import { CircleAlert, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody } from '@/components/ui/Card'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { getHistoryStatusBadge, HISTORY_FILTER_STATUSES } from '@/lib/domainLabels'
import { formatLocalTimezoneLabel } from '@/lib/historyDateRange'
import { cn } from '@/lib/utils'
import type { Gpu, TaskState } from '@/types/api'

export interface HistoryFilterBarProps {
  gpu: Gpu | 'ALL'
  status: TaskState | 'ALL'
  dateFrom: string
  dateTo: string
  isDateRangeInvalid: boolean
  hasActiveFilters: boolean
  onGpuChange: (value: Gpu | 'ALL') => void
  onStatusChange: (value: TaskState | 'ALL') => void
  onDateFromChange: (value: string) => void
  onDateToChange: (value: string) => void
  onReset: () => void
}

export function HistoryFilterBar({
  gpu,
  status,
  dateFrom,
  dateTo,
  isDateRangeInvalid,
  hasActiveFilters,
  onGpuChange,
  onStatusChange,
  onDateFromChange,
  onDateToChange,
  onReset,
}: HistoryFilterBarProps) {
  const gpuId = React.useId()
  const statusId = React.useId()
  const dateFromId = React.useId()
  const dateToId = React.useId()
  const dateErrorId = React.useId()
  const timezoneLabel = React.useMemo(() => formatLocalTimezoneLabel(), [])
  const dateInputErrorClass = isDateRangeInvalid
    ? 'border-status-danger focus:border-status-danger'
    : undefined

  return (
    <Panel>
      <PanelBody className="space-y-2.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:flex lg:items-end lg:gap-3">
            <div className="lg:w-36">
              <Label htmlFor={gpuId}>GPU</Label>
              <SelectField
                id={gpuId}
                aria-label="按 GPU 筛选"
                value={gpu}
                onChange={(e) => onGpuChange(e.target.value as Gpu | 'ALL')}
              >
                <option value="ALL">全部 GPU</option>
                <option value="T4">NVIDIA T4</option>
                <option value="L4">NVIDIA L4</option>
                <option value="G4">NVIDIA G4</option>
                <option value="A100">NVIDIA A100</option>
                <option value="H100">NVIDIA H100</option>
              </SelectField>
            </div>
            <div className="lg:w-36">
              <Label htmlFor={statusId}>状态</Label>
              <SelectField
                id={statusId}
                aria-label="按状态筛选"
                value={status}
                onChange={(e) => onStatusChange(e.target.value as TaskState | 'ALL')}
              >
                <option value="ALL">全部状态</option>
                {HISTORY_FILTER_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {getHistoryStatusBadge(st).label}
                  </option>
                ))}
              </SelectField>
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-end">
              <div className="min-w-0">
                <Label htmlFor={dateFromId}>起始日期</Label>
                <Input
                  id={dateFromId}
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  aria-invalid={isDateRangeInvalid || undefined}
                  aria-describedby={isDateRangeInvalid ? dateErrorId : undefined}
                  className={cn(dateInputErrorClass)}
                  onChange={(e) => onDateFromChange(e.target.value)}
                />
              </div>
              <span
                aria-hidden="true"
                className="flex h-5 items-center justify-center px-0.5 text-xs text-text-tertiary sm:h-8"
              >
                至
              </span>
              <div className="min-w-0">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <Label htmlFor={dateToId} className="mb-0">
                    结束日期
                  </Label>
                  <span className="whitespace-nowrap text-caption text-text-tertiary">
                    {timezoneLabel}
                  </span>
                </div>
                <Input
                  id={dateToId}
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  aria-invalid={isDateRangeInvalid || undefined}
                  aria-describedby={isDateRangeInvalid ? dateErrorId : undefined}
                  className={cn(dateInputErrorClass)}
                  onChange={(e) => onDateToChange(e.target.value)}
                />
              </div>
            </div>
          </div>

          {hasActiveFilters ? (
            <div className="flex items-end">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={onReset}
                className="w-full sm:w-auto"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                重置筛选
              </Button>
            </div>
          ) : null}
        </div>

        {isDateRangeInvalid ? (
          <p
            id={dateErrorId}
            role="alert"
            className="flex items-center gap-1.5 text-xs text-status-danger"
          >
            <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>起始日期不能晚于结束日期</span>
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  )
}
