import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MetricChart } from '@/components/charts/MetricChart'
import { PercentTelemetryBar, VramTelemetryBar } from '@/components/ui/TelemetryBar'
import {
  formatPercentUsageText,
  formatVramUsageText,
  getVramUsageGb,
  getVramUsagePercent,
} from '@/lib/telemetry'

describe('MetricChart', () => {
  it('renders error banner with retry action when isError is true', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()

    render(
      <MetricChart
        variant="line"
        data={[]}
        xDataKey="label"
        yDataKey="cu"
        tooltipFormatter={(v) => [`${String(v)} CU`, '日消费']}
        isError
        error={new Error('network timeout')}
        errorTitle="每日消费趋势加载失败"
        onRetry={onRetry}
      />,
    )

    expect(screen.getByText('每日消费趋势加载失败')).toBeInTheDocument()
    expect(screen.getByText('network timeout')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('renders empty state when emptyTitle is provided and data is empty', () => {
    render(
      <MetricChart
        variant="line"
        data={[]}
        xDataKey="label"
        yDataKey="cu"
        tooltipFormatter={(v) => [`${String(v)} CU`, '日消费']}
        emptyTitle="暂无算力消费采样"
        emptyDescription="产生运行实例并完成计费采样后，此处将展示消费趋势。"
      />,
    )

    expect(screen.getByText('暂无算力消费采样')).toBeInTheDocument()
    expect(
      screen.getByText('产生运行实例并完成计费采样后，此处将展示消费趋势。'),
    ).toBeInTheDocument()
  })

  it('renders empty state when all yDataKey values are null or undefined', () => {
    render(
      <MetricChart
        variant="bar"
        data={[
          { month: '2026-04', cu: null },
          { month: '2026-05', cu: undefined },
        ]}
        xDataKey="month"
        yDataKey="cu"
        tooltipFormatter={(v) => [v != null ? `${Number(v).toFixed(1)} CU` : '不可用', '月消费']}
        emptyTitle="暂无每月消费数据"
        emptyDescription="产生已完成计费采样的运行记录后，此处将展示每月 CU 消费统计。"
      />,
    )

    expect(screen.getByText('暂无每月消费数据')).toBeInTheDocument()
    expect(
      screen.getByText('产生已完成计费采样的运行记录后，此处将展示每月 CU 消费统计。'),
    ).toBeInTheDocument()
  })

  it('renders local skeleton when isLoading is true and refreshing opacity when isRefreshing is true', () => {
    const { container, rerender } = render(
      <MetricChart
        variant="line"
        data={[]}
        xDataKey="label"
        yDataKey="cu"
        tooltipFormatter={(v) => [`${String(v)} CU`, '日消费']}
        isLoading
        loadingLabel="正在加载每日消费趋势"
        emptyTitle="暂无每日消费数据"
      />,
    )

    expect(screen.getByRole('status', { name: '正在加载每日消费趋势' })).toBeInTheDocument()
    expect(screen.queryByText('暂无每日消费数据')).not.toBeInTheDocument()

    rerender(
      <MetricChart
        variant="line"
        data={[{ label: '05-01', cu: 0.06 }]}
        xDataKey="label"
        yDataKey="cu"
        tooltipFormatter={(v) => [`${Number(v).toFixed(2)} CU`, '日消费']}
        isRefreshing
      />,
    )

    expect(container.querySelector('.opacity-65')).toBeInTheDocument()
  })

  it('renders line and bar chart containers with data', () => {
    const { container, rerender } = render(
      <MetricChart
        variant="line"
        data={[
          { label: '05-01', cu: 1.5 },
          { label: '05-02', cu: 2.3 },
        ]}
        xDataKey="label"
        yDataKey="cu"
        heightClass="h-60"
        tooltipFormatter={(v) => [`${Number(v).toFixed(2)} CU`, '实测消费']}
      />,
    )

    expect(container.querySelector('.h-60')).toBeInTheDocument()
    expect(container.querySelector('.recharts-responsive-container')).toBeInTheDocument()

    rerender(
      <MetricChart
        variant="bar"
        data={[{ month: '2026-05', cu: 12.4 }]}
        xDataKey="month"
        yDataKey="cu"
        tooltipFormatter={(v) => [`${Number(v).toFixed(1)} CU`, '月消费']}
      />,
    )

    expect(container.querySelector('.h-56')).toBeInTheDocument()
    expect(container.querySelector('.recharts-responsive-container')).toBeInTheDocument()
  })

  it('renders line chart with automatic Y-axis width and CU unit', () => {
    const { container } = render(
      <MetricChart
        variant="line"
        data={[
          { label: '05-01', cu: 0.004 },
          { label: '05-02', cu: 0.008 },
          { label: '05-03', cu: 0.045 },
        ]}
        xDataKey="label"
        yDataKey="cu"
        heightClass="h-60"
        margin={{ top: 14, right: 12, left: 4, bottom: 0 }}
        yAxisUnit=" CU"
        yAxisWidth="auto"
        tooltipFormatter={(v) => [`${Number(v).toFixed(2)} CU`, '日消费']}
      />,
    )

    expect(container.querySelector('.h-60')).toBeInTheDocument()
    expect(container.querySelector('.recharts-responsive-container')).toBeInTheDocument()
  })
})

describe('telemetry helpers and bars', () => {
  it('converts MiB VRAM metrics to GB and formats usage safely', () => {
    expect(
      getVramUsageGb({ vram_used_mib: 16384, vram_total_mib: 24576 }),
    ).toEqual({
      vramUsedGb: 16,
      vramTotalGb: 24,
    })
    expect(getVramUsageGb(null)).toEqual({
      vramUsedGb: null,
      vramTotalGb: null,
    })

    expect(getVramUsagePercent(12, 24)).toBe(50)
    expect(getVramUsagePercent(12, 0)).toBe(0)
    expect(getVramUsagePercent(null, 24)).toBe(0)

    expect(formatVramUsageText(12.34, 24)).toBe('12.3 / 24.0 GB')
    expect(formatVramUsageText(null, 24)).toBe('不可用')
    expect(formatPercentUsageText(72)).toBe('72%')
    expect(formatPercentUsageText(null)).toBe('不可用')
  })

  it('renders PercentTelemetryBar and VramTelemetryBar for available and unavailable values', () => {
    render(
      <div>
        <PercentTelemetryBar label="GPU 利用率" percent={72} />
        <PercentTelemetryBar label="CPU 使用率" percent={null} />
        <VramTelemetryBar vramUsedGb={12} vramTotalGb={24} />
        <VramTelemetryBar label="备用显存" vramUsedGb={null} vramTotalGb={null} />
      </div>,
    )

    expect(screen.getByText('GPU 利用率')).toBeInTheDocument()
    expect(screen.getByText('72%')).toBeInTheDocument()
    expect(screen.getByText('CPU 使用率')).toBeInTheDocument()
    expect(screen.getByText('显存占用')).toBeInTheDocument()
    expect(screen.getByText('12.0 / 24.0 GB')).toBeInTheDocument()
    expect(screen.getByText('备用显存')).toBeInTheDocument()
    expect(screen.getAllByText('不可用')).toHaveLength(2)

    const bars = screen.getAllByRole('progressbar')
    expect(bars[0]).toHaveAttribute('aria-valuenow', '72')
    expect(bars[1]).toHaveAttribute('aria-valuenow', '0')
    expect(bars[2]).toHaveAttribute('aria-valuenow', '50')
    expect(bars[3]).toHaveAttribute('aria-valuenow', '0')
  })
})
