import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { BarChart3, CalendarClock, Clock, Cpu, TrendingUp } from 'lucide-react'
import { useNavigate } from 'react-router'
import { MetricChart } from '@/components/charts/MetricChart'
import {
  computeDefaultEndTime,
  type DailySchedulePrefill,
} from '@/components/scheduler/dailyScheduleUtils'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { SelectField } from '@/components/ui/Input'
import { MetricCard } from '@/components/ui/MetricCard'
import { ProgressBar } from '@/components/ui/Progress'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { analyticsQueryOptions, useAnalytics } from '@/hooks'
import { cn, formatCu, formatDurationSeconds, formatNumber, getErrorMessage } from '@/lib/utils'
import type { Bucket, Gpu } from '@/types/api'

const MIN_NORMAL_SAMPLES = 5
const FALLBACK_HEATMAP_TIMEZONE = 'Asia/Taipei'
const EMPTY_BUCKETS: Bucket[] = []

const HEAT_CELL_STYLE_0: React.CSSProperties = {
  backgroundColor: 'var(--heat-0-bg)',
  color: 'var(--heat-0-fg)',
}
const HEAT_CELL_STYLE_LOW: React.CSSProperties = {
  backgroundColor: 'var(--heat-low-bg)',
  color: 'var(--heat-low-fg)',
}
const HEAT_CELL_STYLE_MID: React.CSSProperties = {
  backgroundColor: 'var(--heat-mid-bg)',
  color: 'var(--heat-mid-fg)',
}
const HEAT_CELL_STYLE_HIGH: React.CSSProperties = {
  backgroundColor: 'var(--heat-high-bg)',
  color: 'var(--heat-high-fg)',
}
const HEAT_CELL_STYLE_100: React.CSSProperties = {
  backgroundColor: 'var(--heat-100-bg)',
  color: 'var(--heat-100-fg)',
}

export const DAILY_TOOLTIP_FORMATTER = (v: unknown): [string, string] => [
  v != null ? `${Number(v).toFixed(2)} CU` : '不可用',
  '实测消费',
]

export const MONTHLY_TOOLTIP_FORMATTER = (v: unknown): [string, string] => [
  v != null ? `${Number(v).toFixed(1)} CU` : '不可用',
  '月消费',
]

function getBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (tz && tz.length <= 64 && !tz.startsWith('/') && !tz.includes('..')) {
      return tz
    }
  } catch {
    // Ignore Intl errors and fall back
  }
  return FALLBACK_HEATMAP_TIMEZONE
}
const HEATMAP_GPUS: Gpu[] = ['T4', 'L4', 'G4', 'A100', 'H100']
const ISO_WEEKDAYS: Array<{ iso: number; label: string }> = [
  { iso: 1, label: '周一' },
  { iso: 2, label: '周二' },
  { iso: 3, label: '周三' },
  { iso: 4, label: '周四' },
  { iso: 5, label: '周五' },
  { iso: 6, label: '周六' },
  { iso: 7, label: '周日' },
]
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))

function formatHeatPercent(ratio: number): string {
  if (ratio <= 0) return '0%'
  if (ratio >= 1) return '100%'
  const rounded = Math.round(ratio * 100)
  if (rounded <= 0) return '<1%'
  if (rounded >= 100) return '>99%'
  return `${rounded}%`
}

function getHeatCellStyle(bucket: Bucket | undefined): React.CSSProperties | undefined {
  if (!bucket || bucket.requests <= 0 || bucket.success_ratio === null) {
    return undefined
  }
  const r = bucket.success_ratio
  if (r <= 0) return HEAT_CELL_STYLE_0
  if (r >= 1) return HEAT_CELL_STYLE_100
  const pct = r * 100
  if (pct < 40) return HEAT_CELL_STYLE_LOW
  if (pct < 70) return HEAT_CELL_STYLE_MID
  return HEAT_CELL_STYLE_HIGH
}

interface HeatmapCellSelection {
  dayIso: number
  dayLabel: string
  hour: string
  bucket: Bucket | undefined
}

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
  if (!activeCell) {
    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle/40 px-3 py-2 text-xs">
        <span className="text-text-tertiary">
          悬停或点击任意时间格子查看按次尝试成功率与样本数，点击后可一键预填每日定时窗口（1-00 表示{' '}
          {heatmapTimezone} 周一 00:00）
        </span>
      </div>
    )
  }

  const { bucket } = activeCell
  let summaryText: string
  if (!bucket || bucket.requests <= 0 || bucket.success_ratio === null) {
    summaryText = '无样本（0 次有效尝试）'
  } else if (bucket.requests < MIN_NORMAL_SAMPLES) {
    summaryText = `成功率 ${formatHeatPercent(bucket.success_ratio)}（样本少：仅 ${bucket.requests} 次尝试，成功 ${bucket.successes} 次）`
  } else {
    summaryText = `成功率 ${formatHeatPercent(bucket.success_ratio)} · 尝试 ${bucket.requests} 次（成功 ${bucket.successes} 次）`
  }

  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle/40 px-3 py-2 text-xs">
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
  return (
    <div className="overflow-x-auto pb-2">
      <div className="min-w-[880px]">
        <div className="mb-1.5 grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 text-center text-[10px] text-text-tertiary mono-num">
          <div />
          {HOURS.map((h) => (
            <div key={h}>{h}</div>
          ))}
        </div>

        <div className="space-y-1">
          {ISO_WEEKDAYS.map((day) => (
            <div
              key={day.iso}
              className="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] items-center gap-1"
            >
              <span className="text-[11px] text-text-secondary">{day.label}</span>
              {HOURS.map((hour) => {
                const key = `${day.iso}-${hour}`
                const bucket = cellMap.get(key)
                const noSamples =
                  !bucket || bucket.requests <= 0 || bucket.success_ratio === null
                const lowSample =
                  !noSamples && bucket.requests < MIN_NORMAL_SAMPLES
                const pctLabel = noSamples
                  ? ''
                  : formatHeatPercent(bucket.success_ratio!)
                const isSelected =
                  selectedCell?.dayIso === day.iso && selectedCell.hour === hour
                const cellData: HeatmapCellSelection = {
                  dayIso: day.iso,
                  dayLabel: day.label,
                  hour,
                  bucket,
                }
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelectCell(cellData)}
                    onMouseEnter={() => onHoverCell(cellData)}
                    onFocus={() => onHoverCell(cellData)}
                    aria-label={
                      noSamples
                        ? `${day.label} ${heatmapTimezone} ${hour}:00 无样本`
                        : lowSample
                          ? `${day.label} ${heatmapTimezone} ${hour}:00 成功率 ${pctLabel}（样本少，仅 ${bucket.requests} 次）`
                          : `${day.label} ${heatmapTimezone} ${hour}:00 成功率 ${pctLabel}（${bucket.requests} 次）`
                    }
                    className={`relative flex h-7 w-full items-center justify-center rounded-[3px] border text-[10px] font-medium mono-num leading-none transition-transform hover:scale-105 hover:border-text-primary/60 cursor-pointer ${
                      isSelected
                        ? 'ring-2 ring-accent ring-offset-1 ring-offset-bg-surface'
                        : ''
                    } ${
                      noSamples
                        ? 'heat-insufficient-cell border-border-subtle'
                        : lowSample
                          ? 'border-dashed border-text-primary/45'
                          : 'border-transparent'
                    }`}
                    style={getHeatCellStyle(bucket)}
                  >
                    {!noSamples ? (
                      <>
                        <span>{pctLabel}</span>
                        {lowSample ? (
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
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[11px] text-text-tertiary sm:gap-2">
      <span className="inline-flex items-center gap-1">
        <span className="heat-insufficient-cell inline-block h-3 w-3 rounded-[2px] border border-border-default" />
        无样本 (0)
      </span>
      <span className="inline-flex items-center gap-1">
        <span
          className="inline-block h-3 w-3 rounded-[2px]"
          style={HEAT_CELL_STYLE_0}
        />
        0%
      </span>
      <span className="inline-flex items-center gap-1">
        <span
          className="inline-block h-3 w-3 rounded-[2px]"
          style={HEAT_CELL_STYLE_LOW}
        />
        1–39%
      </span>
      <span className="inline-flex items-center gap-1">
        <span
          className="inline-block h-3 w-3 rounded-[2px]"
          style={HEAT_CELL_STYLE_MID}
        />
        40–69%
      </span>
      <span className="inline-flex items-center gap-1">
        <span
          className="inline-block h-3 w-3 rounded-[2px]"
          style={HEAT_CELL_STYLE_HIGH}
        />
        70–99%
      </span>
      <span className="inline-flex items-center gap-1">
        <span
          className="inline-block h-3 w-3 rounded-[2px]"
          style={HEAT_CELL_STYLE_100}
        />
        100%
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="relative inline-block h-3 w-3 rounded-[2px] border border-dashed border-text-secondary/70 bg-bg-subtle">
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
                  className="text-[11px] text-text-tertiary"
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

function KpiGridSkeleton() {
  return (
    <div
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      role="status"
      aria-label="正在加载算力汇总指标"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="rounded-lg border border-border-subtle bg-bg-surface p-4">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-3 h-7 w-28" />
          <Skeleton className="mt-2 h-3 w-24" />
        </div>
      ))}
    </div>
  )
}

function GpuBreakdownTableSkeleton() {
  return (
    <div className="space-y-2.5" role="status" aria-label="正在加载 GPU 型号统计">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  )
}

export function AnalyticsPage() {
  const queryClient = useQueryClient()
  const heatmapTimezone = React.useMemo(() => getBrowserTimezone(), [])

  // Prefetch the initial heatmap query in parallel with page-level queries
  // so WeekdayHourHeatmap mounts without an extra request waterfall.
  React.useLayoutEffect(() => {
    void queryClient.prefetchQuery(
      analyticsQueryOptions({
        group_by: 'weekday_hour',
        limit: 168,
        metric: 'attempts',
        timezone: heatmapTimezone,
      }),
    )
  }, [queryClient, heatmapTimezone])

  const gpuQuery = useAnalytics({ group_by: 'gpu' })
  const dayQuery = useAnalytics({ group_by: 'day', limit: 30 })
  const monthQuery = useAnalytics({ group_by: 'month', limit: 12 })

  const gpuBuckets = gpuQuery.data?.items ?? EMPTY_BUCKETS
  const dayBuckets = dayQuery.data?.items ?? EMPTY_BUCKETS
  const monthBuckets = monthQuery.data?.items ?? EMPTY_BUCKETS

  const {
    totalMeasuredCu,
    hasUnknownCosts,
    totalRuntimeHours,
    totalRequests,
    totalSuccesses,
    overallSuccessRate,
    weightedAvgWait,
  } = React.useMemo(() => {
    // Per docs/frontend-integration.md: NEVER sum unknown (null) costs as zero
    const knownCuBuckets = gpuBuckets.filter((b) => b.measured_cu !== null)
    const measuredCu =
      knownCuBuckets.length > 0
        ? knownCuBuckets.reduce((acc, b) => acc + (b.measured_cu ?? 0), 0)
        : null
    const unknownCosts = gpuBuckets.some((b) => b.measured_cu === null)

    const runtimeHours =
      gpuBuckets.reduce((acc, b) => acc + (b.runtime_seconds ?? 0), 0) / 3600
    const requests = gpuBuckets.reduce((acc, b) => acc + b.requests, 0)
    const successes = gpuBuckets.reduce((acc, b) => acc + b.successes, 0)
    const successRate = requests > 0 ? (successes / requests) * 100 : null

    const waitBuckets = gpuBuckets.filter(
      (b) => b.average_wait_seconds !== null && b.successes > 0,
    )
    const avgWait =
      waitBuckets.length > 0
        ? waitBuckets.reduce(
            (acc, b) => acc + (b.average_wait_seconds ?? 0) * b.successes,
            0,
          ) / waitBuckets.reduce((acc, b) => acc + b.successes, 0)
        : null

    return {
      totalMeasuredCu: measuredCu,
      hasUnknownCosts: unknownCosts,
      totalRuntimeHours: runtimeHours,
      totalRequests: requests,
      totalSuccesses: successes,
      overallSuccessRate: successRate,
      weightedAvgWait: avgWait,
    }
  }, [gpuBuckets])

  const dailyChartData = React.useMemo(
    () =>
      dayBuckets.map((b) => ({
        label: b.key.slice(5),
        cu: b.measured_cu,
      })),
    [dayBuckets],
  )

  const monthlyChartData = React.useMemo(
    () =>
      monthBuckets.map((b) => ({
        month: b.key,
        cu: b.measured_cu,
      })),
    [monthBuckets],
  )

  const refetchDay = dayQuery.refetch
  const handleRetryDay = React.useCallback(() => {
    void refetchDay()
  }, [refetchDay])

  const refetchMonth = monthQuery.refetch
  const handleRetryMonth = React.useCallback(() => {
    void refetchMonth()
  }, [refetchMonth])

  const isGpuRefreshing = gpuQuery.isPlaceholderData && gpuQuery.isFetching
  const isDayRefreshing = dayQuery.isPlaceholderData && dayQuery.isFetching
  const isMonthRefreshing = monthQuery.isPlaceholderData && monthQuery.isFetching

  return (
    <div className="space-y-4">
      {gpuQuery.isLoading ? (
        <KpiGridSkeleton />
      ) : gpuQuery.isError ? (
        <InlineErrorBanner
          title="算力汇总指标加载失败"
          message={getErrorMessage(gpuQuery.error)}
          onRetry={() => void gpuQuery.refetch()}
          isRetrying={gpuQuery.isFetching}
        />
      ) : (
        <div
          className={`grid grid-cols-2 gap-3 lg:grid-cols-4 transition-opacity ${
            isGpuRefreshing ? 'opacity-65' : ''
          }`}
        >
          <MetricCard
            accent
            label="已知实测消费"
            value={totalMeasuredCu !== null ? formatCu(totalMeasuredCu) : '不可用'}
            icon={<TrendingUp className="h-4 w-4 text-accent" />}
            subtext={hasUnknownCosts ? '部分型号缺少实测费率，未按 0 计入' : '全部 GPU 实测汇总'}
          />
          <MetricCard
            label="累计运行时长"
            value={`${formatNumber(totalRuntimeHours, 1)} h`}
            icon={<Clock className="h-4 w-4" />}
            subtext="按实际分配硬件统计"
          />
          <MetricCard
            label="综合申请成功率"
            value={overallSuccessRate !== null ? `${formatNumber(overallSuccessRate, 1)}%` : '--'}
            icon={<Cpu className="h-4 w-4" />}
            subtext={`成功 ${totalSuccesses} / 有效请求 ${totalRequests}`}
          />
          <MetricCard
            label="平均等待时间"
            value={weightedAvgWait !== null ? formatDurationSeconds(weightedAvgWait) : '--'}
            icon={<BarChart3 className="h-4 w-4" />}
            subtext="仅统计成功分配任务"
          />
        </div>
      )}

      {/* Daily & Monthly Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="每日 CU 消费趋势 (UTC)" description="按日汇总近期算力消费" />
          <PanelBody>
            <MetricChart
              variant="line"
              data={dailyChartData}
              xDataKey="label"
              yDataKey="cu"
              tooltipFormatter={DAILY_TOOLTIP_FORMATTER}
              isLoading={dayQuery.isLoading}
              loadingLabel="正在加载每日消费趋势"
              isRefreshing={isDayRefreshing}
              isError={dayQuery.isError}
              error={dayQuery.error}
              errorTitle="每日消费趋势加载失败"
              isFetching={dayQuery.isFetching}
              onRetry={handleRetryDay}
              emptyTitle="暂无每日消费数据"
              emptyDescription="产生已完成计费采样的运行记录后，此处将展示每日 CU 消费趋势。"
            />
          </PanelBody>
        </Panel>

        <Panel>
          <PanelHeader title="每月 CU 消费统计 (UTC)" description="按月汇总累计算力消费" />
          <PanelBody>
            <MetricChart
              variant="bar"
              data={monthlyChartData}
              xDataKey="month"
              yDataKey="cu"
              tooltipFormatter={MONTHLY_TOOLTIP_FORMATTER}
              isLoading={monthQuery.isLoading}
              loadingLabel="正在加载每月消费统计"
              isRefreshing={isMonthRefreshing}
              isError={monthQuery.isError}
              error={monthQuery.error}
              errorTitle="每月消费统计加载失败"
              isFetching={monthQuery.isFetching}
              onRetry={handleRetryMonth}
              emptyTitle="暂无每月消费数据"
              emptyDescription="产生已完成计费采样的运行记录后，此处将展示每月 CU 消费统计。"
            />
          </PanelBody>
        </Panel>
      </div>

      {/* GPU Breakdown Table */}
      <Panel>
        <PanelHeader
          title="各 GPU 型号消费占比与调度表现"
          description="按 GPU 型号汇总 · 未知消费标注为「不可用」"
        />
        {gpuQuery.isLoading ? (
          <PanelBody>
            <GpuBreakdownTableSkeleton />
          </PanelBody>
        ) : gpuQuery.isError ? (
          <PanelBody>
            <InlineErrorBanner
              title="GPU 型号统计加载失败"
              message={getErrorMessage(gpuQuery.error)}
              onRetry={() => void gpuQuery.refetch()}
              isRetrying={gpuQuery.isFetching}
            />
          </PanelBody>
        ) : gpuBuckets.length === 0 ? (
          <PanelBody>
            <EmptyState
              title="暂无 GPU 型号统计"
              description="产生 GPU 调度或实例运行记录后，此处将展示各型号消费占比与调度表现。"
            />
          </PanelBody>
        ) : (
          <>
            <div
              className={cn(
                'hidden overflow-x-auto transition-opacity md:block',
                isGpuRefreshing && 'opacity-65',
              )}
            >
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border-subtle bg-bg-subtle/50 text-[11px] text-text-tertiary">
                  <tr>
                    <th className="whitespace-nowrap px-4 py-2.5 font-medium">GPU</th>
                    <th className="whitespace-nowrap px-4 py-2.5 font-medium">消费占比</th>
                    <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">
                      实测消费
                    </th>
                    <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">
                      申请成功率
                    </th>
                    <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">
                      平均等待
                    </th>
                    <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">
                      运行时长
                    </th>
                    <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">
                      样本数
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {gpuBuckets.map((row) => {
                    const share =
                      totalMeasuredCu && row.measured_cu !== null
                        ? (row.measured_cu / totalMeasuredCu) * 100
                        : null
                    return (
                      <tr key={row.key} className="hover:bg-bg-subtle/40">
                        <td className="whitespace-nowrap px-4 py-2.5 font-medium text-text-primary">
                          NVIDIA {row.key}
                        </td>
                        <td className="w-44 whitespace-nowrap px-4 py-2.5">
                          {share !== null ? (
                            <div className="flex items-center gap-2">
                              <ProgressBar value={share} className="w-24" />
                              <span className="mono-num text-text-secondary">
                                {formatNumber(share, 1)}%
                              </span>
                            </div>
                          ) : (
                            <span className="text-text-tertiary">不可用</span>
                          )}
                        </td>
                        <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-primary">
                          {row.measured_cu !== null ? formatCu(row.measured_cu) : '不可用'}
                        </td>
                        <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-accent">
                          {row.success_ratio !== null
                            ? `${formatNumber(row.success_ratio * 100, 1)}%`
                            : '--'}
                        </td>
                        <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-secondary">
                          {row.average_wait_seconds !== null
                            ? formatDurationSeconds(row.average_wait_seconds)
                            : '--'}
                        </td>
                        <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-secondary">
                          {row.runtime_seconds !== null
                            ? `${formatNumber(row.runtime_seconds / 3600, 1)} h`
                            : '不可用'}
                        </td>
                        <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-tertiary">
                          {row.requests}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile GPU Cards */}
            <div
              data-testid="analytics-gpu-mobile-cards"
              className={cn(
                'space-y-3 p-3.5 transition-opacity md:hidden',
                isGpuRefreshing && 'opacity-65',
              )}
            >
              {gpuBuckets.map((row) => {
                const share =
                  totalMeasuredCu && row.measured_cu !== null
                    ? (row.measured_cu / totalMeasuredCu) * 100
                    : null
                return (
                  <article
                    key={row.key}
                    className="space-y-3 rounded-lg border border-border-subtle bg-bg-inset/70 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-medium text-text-primary">
                        NVIDIA {row.key}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[11px] text-text-tertiary">申请成功率</span>
                        <span className="mono-num font-medium text-accent">
                          {row.success_ratio !== null
                            ? `${formatNumber(row.success_ratio * 100, 1)}%`
                            : '--'}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-text-tertiary">消费占比</span>
                        {share !== null ? (
                          <span className="mono-num text-text-secondary">
                            {formatNumber(share, 1)}%
                          </span>
                        ) : (
                          <span className="text-text-tertiary">不可用</span>
                        )}
                      </div>
                      {share !== null ? <ProgressBar value={share} /> : null}
                    </div>

                    <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border-subtle pt-2.5 text-xs">
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <span className="shrink-0 text-[11px] text-text-tertiary">实测消费</span>
                        <span className="mono-num truncate text-text-primary">
                          {row.measured_cu !== null ? formatCu(row.measured_cu) : '不可用'}
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <span className="shrink-0 text-[11px] text-text-tertiary">平均等待</span>
                        <span className="mono-num truncate text-text-secondary">
                          {row.average_wait_seconds !== null
                            ? formatDurationSeconds(row.average_wait_seconds)
                            : '--'}
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <span className="shrink-0 text-[11px] text-text-tertiary">运行时长</span>
                        <span className="mono-num truncate text-text-secondary">
                          {row.runtime_seconds !== null
                            ? `${formatNumber(row.runtime_seconds / 3600, 1)} h`
                            : '不可用'}
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <span className="shrink-0 text-[11px] text-text-tertiary">样本数</span>
                        <span className="mono-num truncate text-text-tertiary">{row.requests}</span>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          </>
        )}
      </Panel>

      {/* 7x24 Local Timezone Attempts Success Rate Heatmap */}
      <WeekdayHourHeatmap heatmapTimezone={heatmapTimezone} />
    </div>
  )
}
