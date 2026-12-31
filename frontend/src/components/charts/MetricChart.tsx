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
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { cn, getErrorMessage } from '@/lib/utils'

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
  yAxisWidth?: number
  isError?: boolean
  error?: unknown
  errorTitle?: string
  isFetching?: boolean
  onRetry?: () => void
  emptyTitle?: string
  emptyDescription?: string
}

export const MetricChart = React.memo(function MetricChart({
  variant,
  data,
  xDataKey,
  yDataKey,
  tooltipFormatter,
  heightClass = 'h-56',
  margin = DEFAULT_CHART_MARGIN,
  yAxisUnit,
  yAxisWidth,
  isError = false,
  error,
  errorTitle = '图表加载失败',
  isFetching = false,
  onRetry,
  emptyTitle,
  emptyDescription,
}: MetricChartProps) {
  if (isError) {
    return (
      <InlineErrorBanner
        title={errorTitle}
        message={getErrorMessage(error)}
        onRetry={onRetry}
        isRetrying={isFetching}
      />
    )
  }

  if (emptyTitle && data.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription ?? ''} />
  }

  const ChartComponent = variant === 'line' ? LineChart : BarChart

  return (
    <div className={cn(heightClass, 'w-full')}>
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
})
