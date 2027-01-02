import * as React from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { formatApiError } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'

const DEFAULT_CHART_MARGIN = { top: 8, right: 12, left: -14, bottom: 0 }

const AXIS_TICK_STYLE = { fill: 'var(--text-tertiary)', fontSize: 11 }

const TOOLTIP_CONTENT_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--bg-elevated)',
  borderColor: 'var(--border-default)',
  borderRadius: '6px',
  fontSize: '12px',
  color: 'var(--text-primary)',
}

export type MetricChartDatum = Record<string, string | number | null | undefined>

export interface MetricChartProps {
  variant: 'line' | 'bar'
  data: MetricChartDatum[]
  xDataKey: string
  yDataKey: string
  tooltipFormatter: (value: unknown) => [string, string]
  heightClass?: string
  margin?: { top?: number; right?: number; left?: number; bottom?: number }
  yAxisUnit?: string
  yAxisWidth?: number | 'auto'
  isLoading?: boolean
  loadingLabel?: string
  isRefreshing?: boolean
  isError?: boolean
  error?: unknown
  errorTitle?: string
  isFetching?: boolean
  onRetry?: () => void
  emptyTitle?: string
  emptyDescription?: string
}

function hasRenderablePoints(data: MetricChartDatum[], yDataKey: string): boolean {
  return data.some((item) => item[yDataKey] != null)
}

function MetricChartCanvas({
  variant,
  data,
  xDataKey,
  yDataKey,
  tooltipFormatter,
  heightClass,
  margin,
  yAxisUnit,
  yAxisWidth,
  isRefreshing,
}: {
  variant: 'line' | 'bar'
  data: MetricChartDatum[]
  xDataKey: string
  yDataKey: string
  tooltipFormatter: (value: unknown) => [string, string]
  heightClass: string
  margin: { top?: number; right?: number; left?: number; bottom?: number }
  yAxisUnit?: string
  yAxisWidth?: number | 'auto'
  isRefreshing?: boolean
}) {
  const ChartComponent = variant === 'line' ? LineChart : BarChart

  return (
    <div className={cn(heightClass, 'w-full transition-opacity', isRefreshing && 'opacity-65')}>
      <ResponsiveContainer width="100%" height="100%">
        <ChartComponent data={data} margin={margin}>
          <CartesianGrid
            stroke="var(--border-subtle)"
            strokeDasharray="3 3"
            vertical={false}
          />
          <XAxis
            dataKey={xDataKey}
            tick={AXIS_TICK_STYLE}
            axisLine={{ stroke: 'var(--border-subtle)' }}
            tickLine={false}
          />
          <YAxis
            tick={AXIS_TICK_STYLE}
            axisLine={false}
            tickLine={false}
            unit={yAxisUnit}
            width={yAxisWidth}
          />
          <Tooltip
            contentStyle={TOOLTIP_CONTENT_STYLE}
            formatter={(value) => tooltipFormatter(value)}
          />
          {variant === 'line' ? (
            <Line
              type="monotone"
              dataKey={yDataKey}
              stroke="var(--accent)"
              strokeWidth={2}
              dot={{ r: 2.5, fill: 'var(--accent)' }}
              isAnimationActive={false}
              connectNulls={false}
            />
          ) : (
            <Bar
              dataKey={yDataKey}
              fill="var(--accent)"
              radius={[3, 3, 0, 0]}
              isAnimationActive={false}
            />
          )}
        </ChartComponent>
      </ResponsiveContainer>
    </div>
  )
}

export const MetricChart = React.memo(function MetricChart(props: MetricChartProps) {
  const heightClass = props.heightClass ?? 'h-56'

  if (props.isError) {
    return (
      <InlineErrorBanner
        title={props.errorTitle ?? '图表加载失败'}
        message={formatApiError(props.error)}
        onRetry={props.onRetry}
        isRetrying={Boolean(props.isFetching)}
      />
    )
  }

  if (props.isLoading) {
    return (
      <div role="status" aria-label={props.loadingLabel ?? '正在加载图表'}>
        <Skeleton className={cn(heightClass, 'w-full')} />
      </div>
    )
  }

  if (props.emptyTitle && !hasRenderablePoints(props.data, props.yDataKey)) {
    return <EmptyState title={props.emptyTitle} description={props.emptyDescription ?? ''} />
  }

  return (
    <MetricChartCanvas
      variant={props.variant}
      data={props.data}
      xDataKey={props.xDataKey}
      yDataKey={props.yDataKey}
      tooltipFormatter={props.tooltipFormatter}
      heightClass={heightClass}
      margin={props.margin ?? DEFAULT_CHART_MARGIN}
      yAxisUnit={props.yAxisUnit}
      yAxisWidth={props.yAxisWidth}
      isRefreshing={props.isRefreshing}
    />
  )
})
