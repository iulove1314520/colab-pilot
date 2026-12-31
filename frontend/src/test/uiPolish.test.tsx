import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Link } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { GpuHardwareSelector } from '@/components/scheduler/GpuHardwareSelector'
import { LogViewer } from '@/components/ui/LogViewer'
import { MetricCard } from '@/components/ui/MetricCard'
import type { Hardware, Log } from '@/types/api'
import indexHtmlRaw from '../../index.html?raw'

function makeLog(id: number, message = `log line ${id}`): Log {
  return {
    id: `log_${id}`,
    resource_id: 'sess_01',
    at: '2026-01-01T00:00:00Z',
    level: 'info',
    gpu: 'L4',
    code: null,
    message,
  }
}

function setScrollMetrics(
  el: HTMLElement,
  metrics: { scrollHeight: number; clientHeight: number; scrollTop: number },
) {
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    value: metrics.scrollHeight,
  })
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    value: metrics.clientHeight,
  })
  el.scrollTop = metrics.scrollTop
}

describe('LogViewer container-scoped auto-follow', () => {
  it('scrolls only the log container on updates without calling scrollIntoView, pauses when scrolled up, and resumes near bottom', () => {
    const scrollIntoViewSpy = vi.fn()
    const originalScrollIntoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scrollIntoViewSpy

    try {
      const initialLogs = [makeLog(1), makeLog(2)]
      const { rerender } = render(<LogViewer logs={initialLogs} title="会话日志" />)

      const container = screen.getByRole('log', { name: '会话日志' })
      expect(scrollIntoViewSpy).not.toHaveBeenCalled()

      // Simulate scrollable content and append a new log while auto-follow is active
      setScrollMetrics(container, { scrollHeight: 500, clientHeight: 200, scrollTop: 300 })
      rerender(<LogViewer logs={[...initialLogs, makeLog(3)]} title="会话日志" />)
      expect(container.scrollTop).toBe(500)
      expect(scrollIntoViewSpy).not.toHaveBeenCalled()

      // User scrolls upward (more than 24px away from bottom) -> pause auto-follow
      setScrollMetrics(container, { scrollHeight: 500, clientHeight: 200, scrollTop: 120 })
      fireEvent.scroll(container)

      // New log arrives while paused -> container.scrollTop must remain at 120
      setScrollMetrics(container, { scrollHeight: 620, clientHeight: 200, scrollTop: 120 })
      rerender(
        <LogViewer logs={[...initialLogs, makeLog(3), makeLog(4)]} title="会话日志" />,
      )
      expect(container.scrollTop).toBe(120)
      expect(scrollIntoViewSpy).not.toHaveBeenCalled()

      // User scrolls back within 24px of bottom (620 - 405 - 200 = 15 <= 24) -> resume auto-follow
      setScrollMetrics(container, { scrollHeight: 620, clientHeight: 200, scrollTop: 405 })
      fireEvent.scroll(container)

      // Next log arrives -> container auto-scrolls to new scrollHeight
      setScrollMetrics(container, { scrollHeight: 740, clientHeight: 200, scrollTop: 405 })
      rerender(
        <LogViewer
          logs={[...initialLogs, makeLog(3), makeLog(4), makeLog(5)]}
          title="会话日志"
        />,
      )
      expect(container.scrollTop).toBe(740)
      expect(scrollIntoViewSpy).not.toHaveBeenCalled()
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView
    }
  })
})

describe('MetricCard casing and subtext truncation', () => {
  it('renders label without uppercase transformation and truncates string subtext with title', () => {
    const emailSubtext = '账号 very.long.colab.pilot.account@example.com'
    const { container } = render(
      <MetricCard label="当前 CU/h" value="1.96 CU/h" subtext={emailSubtext} />,
    )

    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('min-w-0')

    const labelEl = screen.getByText('当前 CU/h')
    expect(labelEl.className).not.toContain('uppercase')

    const subtextEl = screen.getByText(emailSubtext)
    expect(subtextEl.className).toContain('truncate')
    expect(subtextEl).toHaveAttribute('title', emailSubtext)
  })

  it('renders JSX subtext nodes cleanly without truncate or title attribute', () => {
    render(
      <MemoryRouter>
        <MetricCard
          label="运行实例数量"
          value={2}
          subtext={<Link to="/sessions">管理运行实例</Link>}
        />
      </MemoryRouter>,
    )

    const link = screen.getByRole('link', { name: '管理运行实例' })
    const wrapper = link.parentElement as HTMLElement
    expect(wrapper.className).not.toContain('truncate')
    expect(wrapper).not.toHaveAttribute('title')
  })
})

describe('frontend/index.html viewport meta tag', () => {
  it('allows mobile pinch-to-zoom while preserving viewport-fit=cover', () => {
    const match = indexHtmlRaw.match(
      /<meta\s+[^>]*name=["']viewport["'][^>]*content=["']([^"']+)["'][^>]*>/i,
    )
    expect(match).not.toBeNull()
    const content = match![1]
    expect(content).toContain('width=device-width')
    expect(content).toContain('initial-scale=1.0')
    expect(content).toContain('viewport-fit=cover')
    expect(content).not.toContain('maximum-scale')
  })
})

describe('GpuHardwareSelector mobile card header layout', () => {
  it('places GPU title on primary row and aligns VRAM and rate-source badges on a separate metadata row', () => {
    const hardwareList: Hardware[] = [
      {
        gpu: 'T4',
        selectable: true,
        vram_options_mib: [16384],
        rate: { cu_per_hour: 1.96, source: 'estimated', observed_at: null },
      },
      {
        gpu: 'A100',
        selectable: true,
        vram_options_mib: [40960, 81920],
        rate: {
          cu_per_hour: 11.77,
          source: 'measured',
          observed_at: '2026-01-01T00:00:00Z',
        },
      },
    ]

    render(
      <GpuHardwareSelector
        mode="single"
        priority={[{ gpu: 'T4', min_vram_mib: 0 }]}
        hardwareList={hardwareList}
        statsByGpu={new Map()}
        onModeChange={vi.fn()}
        onToggleGpu={vi.fn()}
      />,
    )

    const t4Meta = screen.getByTestId('gpu-card-meta-T4')
    expect(within(t4Meta).getByText('16GB VRAM')).toBeInTheDocument()
    expect(within(t4Meta).getByText('估算费率')).toBeInTheDocument()
    expect(within(t4Meta).queryByText('NVIDIA T4')).not.toBeInTheDocument()

    const a100Meta = screen.getByTestId('gpu-card-meta-A100')
    expect(within(a100Meta).getByText('40GB / 80GB VRAM')).toBeInTheDocument()
    expect(within(a100Meta).getByText('实测费率')).toBeInTheDocument()
    expect(within(a100Meta).queryByText('NVIDIA A100')).not.toBeInTheDocument()
  })
})
