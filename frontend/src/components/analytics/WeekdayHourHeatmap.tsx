import * as React from 'react'
import { CalendarClock } from 'lucide-react'
import { useNavigate } from 'react-router'
import {
  computeDefaultEndTime,
  type DailySchedulePrefill,
  ISO_WEEKDAYS,
} from '@/components/scheduler/dailyScheduleUtils'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { SelectField } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { InlineErrorBanner } from '@/components/ui/StateViews'
import { useAnalytics } from '@/hooks'
import { getErrorMessage } from '@/lib/utils'
import type { Bucket, Gpu } from '@/types/api'
import {
  buildHeatmapCellDisplay,
  EMPTY_BUCKETS,
  formatHeatmapSummaryText,
  getNextHeatmapCoord,
  HEAT_CELL_STYLE_0,
  HEAT_CELL_STYLE_100,
  HEAT_CELL_STYLE_HIGH,
  HEAT_CELL_STYLE_LOW,
  HEAT_CELL_STYLE_MID,
  HEATMAP_GPUS,
  type HeatmapCellSelection,
  HOURS,
} from './heatmapUtils'

function HeatmapHoverBar({
  activeCell,
  heatmapTimezone,
  heatmapGpu,
  onScheduleCell,
}: {
  activeCell: HeatmapCellSelection | null
  heatmapTimezone: string
  heatmapGpu: Gpu | 'ALL'
  onScheduleCell: (cell: HeatmapCellSelection) => void
}) {
  const summaryText = activeCell ? formatHeatmapSummaryText(activeCell.bucket) : null

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle/40 px-3 py-2 text-xs"
    >
      {!activeCell ? (
        <span className="text-text-tertiary">
          悬停、聚焦或点击任意时间格子查看按次尝试成功率与样本数，点击后可一键预填每日定时窗口（1-00 表示{' '}
          {heatmapTimezone} 周一 00:00）
        </span>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium text-text-primary">
              {activeCell.dayLabel}{' '}
              <span className="mono-num">
                {heatmapTimezone} {activeCell.hour}:00 - {activeCell.hour}:59
              </span>
              {heatmapGpu !== 'ALL' ? (
                <span className="ml-1.5 text-text-tertiary">· NVIDIA {heatmapGpu}</span>
              ) : null}
            </span>
            <span className="mono-num text-text-secondary">{summaryText}</span>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => onScheduleCell(activeCell)}
          >
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            设为每日定时窗口
          </Button>
        </>
      )}
    </div>
  )
}

function HeatmapLoadingSkeleton() {
  return (
    <div className="space-y-2" role="status" aria-label="正在加载热力图">
      <div className="space-y-1.5">
        {ISO_WEEKDAYS.map((day) => (
          <div key={day.iso} className="flex items-center gap-2">
            <Skeleton className="h-4 w-9 shrink-0" />
            <Skeleton className="h-7 w-full" />
          </div>
        ))}
      </div>
      <Skeleton className="h-9 w-full" />
    </div>
  )
}

interface WeekdayHourHeatmapGridProps {
  cellMap: Map<string, Bucket>
  selectedCell: HeatmapCellSelection | null
  heatmapTimezone: string
  onSelectCell: (cell: HeatmapCellSelection) => void
  onHoverCell: (cell: HeatmapCellSelection) => void
}

const WeekdayHourHeatmapGrid = React.memo(function WeekdayHourHeatmapGrid({
  cellMap,
  selectedCell,
  heatmapTimezone,
  onSelectCell,
  onHoverCell,
}: WeekdayHourHeatmapGridProps) {
  const [activeCoord, setActiveCoord] = React.useState<{ row: number; col: number }>({
    row: 0,
    col: 0,
  })
  const cellRefs = React.useRef<Array<HTMLButtonElement | null>>([])

  const handleCellKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, rowIdx: number, colIdx: number) => {
      const next = getNextHeatmapCoord(
        e.key,
        rowIdx,
        colIdx,
        ISO_WEEKDAYS.length,
        HOURS.length,
        e.ctrlKey,
      )
      if (!next) return
      e.preventDefault()
      if (next.row === rowIdx && next.col === colIdx) return
      setActiveCoord(next)
      cellRefs.current[next.row * HOURS.length + next.col]?.focus()
    },
    [],
  )

  return (
    <div className="overflow-x-auto pb-2">
      <div className="min-w-[880px]">
        <div className="mb-1.5 grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 text-center text-micro text-text-tertiary mono-num">
          <div
            data-testid="heatmap-weekday-header-spacer"
            className="sticky left-0 z-10 bg-bg-surface pr-1"
          />
          {HOURS.map((h) => (
            <div key={h}>{h}</div>
          ))}
        </div>

        <div className="space-y-1">
          {ISO_WEEKDAYS.map((day, rowIdx) => (
            <div
              key={day.iso}
              className="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] items-center gap-1"
            >
              <span className="sticky left-0 z-10 flex h-7 items-center bg-bg-surface pr-1 text-caption text-text-secondary">
                {day.label}
              </span>
              {HOURS.map((hour, colIdx) => {
                const key = `${day.iso}-${hour}`
                const bucket = cellMap.get(key)
                const display = buildHeatmapCellDisplay(day.label, hour, heatmapTimezone, bucket)
                const isSelected =
                  selectedCell?.dayIso === day.iso && selectedCell.hour === hour
                const isActiveTabStop = activeCoord.row === rowIdx && activeCoord.col === colIdx
                const flatIndex = rowIdx * HOURS.length + colIdx
                const cellData: HeatmapCellSelection = {
                  dayIso: day.iso,
                  dayLabel: day.label,
                  hour,
                  bucket,
                }
                return (
                  <button
                    key={key}
                    ref={(el) => {
                      cellRefs.current[flatIndex] = el
                    }}
                    type="button"
                    tabIndex={isActiveTabStop ? 0 : -1}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setActiveCoord({ row: rowIdx, col: colIdx })
                      onSelectCell(cellData)
                    }}
                    onKeyDown={(e) => handleCellKeyDown(e, rowIdx, colIdx)}
                    onMouseEnter={() => onHoverCell(cellData)}
                    onFocus={() => onHoverCell(cellData)}
                    aria-label={display.ariaLabel}
                    className={`relative flex h-7 w-full items-center justify-center rounded-2xs border text-micro font-medium mono-num leading-none transition-transform hover:scale-105 hover:border-text-primary/60 motion-reduce:transition-none motion-reduce:hover:scale-100 cursor-pointer ${
                      isSelected
                        ? 'ring-2 ring-accent ring-offset-1 ring-offset-bg-surface'
                        : ''
                    } ${display.borderClass}`}
                    style={display.style}
                  >
                    {!display.noSamples ? (
                      <>
                        <span>{display.pctLabel}</span>
                        {display.lowSample ? (
                          <span
                            aria-hidden="true"
                            className="absolute right-0.5 top-0.5 h-1 w-1 rounded-full bg-current opacity-80"
                          />
                        ) : null}
                      </>
                    ) : null}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
})

function HeatmapLegend() {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-caption text-text-tertiary sm:gap-2">
      <span className="inline-flex items-center gap-1">
        <span className="heat-insufficient-cell inline-block h-3 w-3 rounded-2xs border border-border-default" />
        无样本 (0)
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-3 w-3 rounded-2xs" style={HEAT_CELL_STYLE_0} />
        0%
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-3 w-3 rounded-2xs" style={HEAT_CELL_STYLE_LOW} />
        1–39%
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-3 w-3 rounded-2xs" style={HEAT_CELL_STYLE_MID} />
        40–69%
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-3 w-3 rounded-2xs" style={HEAT_CELL_STYLE_HIGH} />
        70–99%
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-3 w-3 rounded-2xs" style={HEAT_CELL_STYLE_100} />
        100%
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="relative inline-block h-3 w-3 rounded-2xs border border-dashed border-text-secondary/70 bg-bg-subtle">
          <span className="absolute right-0.5 top-0.5 h-1 w-1 rounded-full bg-text-secondary" />
        </span>
        样本少 (1–4)
      </span>
    </div>
  )
}

export function WeekdayHourHeatmap({ heatmapTimezone }: { heatmapTimezone: string }) {
  const navigate = useNavigate()
  const [heatmapGpu, setHeatmapGpu] = React.useState<Gpu | 'ALL'>('ALL')
  const [hoveredCell, setHoveredCell] = React.useState<HeatmapCellSelection | null>(null)
  const [selectedCell, setSelectedCell] = React.useState<HeatmapCellSelection | null>(null)
  const hoveredCellRef = React.useRef<HeatmapCellSelection | null>(null)

  const selectedGpuParam = heatmapGpu === 'ALL' ? undefined : heatmapGpu
  const weekdayHourQuery = useAnalytics(
    {
      group_by: 'weekday_hour',
      limit: 168,
      metric: 'attempts',
      timezone: heatmapTimezone,
      gpu: selectedGpuParam,
    },
    { keepPreviousData: true, retryOnMount: false },
  )

  const weekdayHourBuckets = weekdayHourQuery.data?.items ?? EMPTY_BUCKETS
  const cellMap = React.useMemo(
    () => new Map(weekdayHourBuckets.map((b) => [b.key, b])),
    [weekdayHourBuckets],
  )

  const handleScheduleCell = React.useCallback(
    (cell: HeatmapCellSelection) => {
      const startHour = Number(cell.hour)
      const prefill: DailySchedulePrefill = {
        timezone: heatmapTimezone,
        startTime: `${cell.hour}:00`,
        endTime: computeDefaultEndTime(startHour, 2),
        weekdays: [cell.dayIso],
        gpu: heatmapGpu === 'ALL' ? null : heatmapGpu,
        successRatio: cell.bucket?.success_ratio ?? null,
        dayLabel: cell.dayLabel,
      }
      navigate('/scheduler?tab=daily', { state: { dailySchedulePrefill: prefill } })
    },
    [heatmapGpu, heatmapTimezone, navigate],
  )

  const handleSelectCell = React.useCallback((cell: HeatmapCellSelection) => {
    setSelectedCell(cell)
  }, [])

  const handleHoverCell = React.useCallback(
    (cell: HeatmapCellSelection) => {
      if (selectedCell) return
      const prev = hoveredCellRef.current
      if (
        prev &&
        prev.dayIso === cell.dayIso &&
        prev.hour === cell.hour &&
        prev.bucket === cell.bucket
      ) {
        return
      }
      hoveredCellRef.current = cell
      setHoveredCell(cell)
    },
    [selectedCell],
  )

  const handleGpuChange = React.useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    hoveredCellRef.current = null
    setHeatmapGpu(e.target.value as Gpu | 'ALL')
    setHoveredCell(null)
    setSelectedCell(null)
  }, [])

  const isRefreshing = weekdayHourQuery.isFetching && !weekdayHourQuery.isLoading

  return (
    <Panel>
      <PanelHeader
        title={`7×24 小时申请成功率热力图（${heatmapTimezone}）`}
        description="按单次尝试统计成功与资源不足，排除网络、限流、授权等异常；0 次显示斜纹，1–4 次虚线框角标提示样本少（文字不淡化），≥5 次正常"
        action={
          <div className="flex w-full min-w-0 flex-col items-start gap-2.5 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            <div className="flex items-center gap-2">
              <div className="w-32 shrink-0">
                <SelectField
                  aria-label="热力图 GPU 筛选"
                  value={heatmapGpu}
                  onChange={handleGpuChange}
                >
                  <option value="ALL">全部 GPU</option>
                  {HEATMAP_GPUS.map((g) => (
                    <option key={g} value={g}>
                      NVIDIA {g}
                    </option>
                  ))}
                </SelectField>
              </div>
              {isRefreshing ? (
                <span
                  role="status"
                  aria-live="polite"
                  className="text-caption text-text-tertiary"
                >
                  更新中…
                </span>
              ) : null}
            </div>
            <HeatmapLegend />
          </div>
        }
      />
      <PanelBody>
        {weekdayHourQuery.isError ? (
          <InlineErrorBanner
            title="申请成功率热力图加载失败"
            message={getErrorMessage(weekdayHourQuery.error)}
            onRetry={() => void weekdayHourQuery.refetch()}
            isRetrying={weekdayHourQuery.isFetching}
          />
        ) : weekdayHourQuery.isLoading ? (
          <HeatmapLoadingSkeleton />
        ) : (
          <div className={isRefreshing ? 'opacity-65 transition-opacity' : 'transition-opacity'}>
            <WeekdayHourHeatmapGrid
              cellMap={cellMap}
              selectedCell={selectedCell}
              heatmapTimezone={heatmapTimezone}
              onSelectCell={handleSelectCell}
              onHoverCell={handleHoverCell}
            />

            <HeatmapHoverBar
              activeCell={selectedCell ?? hoveredCell}
              heatmapTimezone={heatmapTimezone}
              heatmapGpu={heatmapGpu}
              onScheduleCell={handleScheduleCell}
            />
          </div>
        )}
      </PanelBody>
    </Panel>
  )
}
