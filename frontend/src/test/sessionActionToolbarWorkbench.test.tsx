import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { CurrentGpuStatusPanel } from '@/components/dashboard/CurrentGpuStatusPanel'
import { SessionExtendControl } from '@/components/sessions/SessionExtendControl'
import { SessionsPage } from '@/pages/SessionsPage'
import type { Session } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now()
  const isoNow = new Date(now).toISOString()
  return {
    id: 'sess-a100-01',
    account_id: 'acc_primary',
    task_id: 'task_01',
    ownership: 'pilot',
    status: 'active',
    gpu: 'A100',
    region: 'us-central1',
    watchdog: 'armed',
    access: 'private_tunnel',
    started_at: new Date(now - 600_000).toISOString(),
    ended_at: null,
    claim_by: null,
    stop_at: new Date(now + 95 * 60_000).toISOString(),
    uptime_seconds: 600,
    rate: {
      source: 'measured',
      cu_per_hour: 11.77,
      observed_at: isoNow,
    },
    estimated_cu: 16.48,
    metrics: {
      source: 'mock',
      sampled_at: isoNow,
      gpu_name: 'NVIDIA A100-SXM4-40GB',
      gpu_percent: 78,
      vram_used_mib: 29081,
      vram_total_mib: 40960,
      cpu_percent: 34,
      memory_percent: 52,
      disk_percent: 41,
    },
    ...overrides,
  }
}

describe('SessionExtendControl compact popover mode', () => {
  it('opens on click, handles +30m/+60m/+120m presets, custom validation, valid submit auto-close, and Escape close', async () => {
    const user = userEvent.setup()
    const onExtend = vi.fn()

    render(<SessionExtendControl mode="popover" onExtend={onExtend} />)

    const trigger = screen.getByRole('button', { name: '延长时长' })
    expect(trigger).toBeInTheDocument()
    expect(trigger.className).toContain('min-h-[36px]')
    expect(screen.queryByRole('button', { name: '延长 30m' })).not.toBeInTheDocument()

    // Open popover and click +60m preset -> submits and closes
    await user.click(trigger)
    expect(await screen.findByRole('button', { name: '延长 30m' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '延长 60m' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '延长 120m' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '延长 60m' }))
    expect(onExtend).toHaveBeenCalledWith(60)
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '延长 60m' })).not.toBeInTheDocument()
    })

    // Reopen popover, enter invalid value -> shows inline alert and keeps popover open
    await user.click(trigger)
    const input = await screen.findByLabelText('自定义延长分钟数')
    await user.type(input, '-5')
    await user.click(screen.getByRole('button', { name: '确认自定义延长' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('请输入大于 0 的正整数分钟数')
    expect(onExtend).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('自定义延长分钟数')).toBeInTheDocument()

    // Escape closes popover and clears validation error on reopen
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByLabelText('自定义延长分钟数')).not.toBeInTheDocument()
    })

    await user.click(trigger)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // Valid custom positive integer submits and closes popover
    const reopenedInput = await screen.findByLabelText('自定义延长分钟数')
    await user.clear(reopenedInput)
    await user.type(reopenedInput, '90')
    await user.click(screen.getByRole('button', { name: '确认自定义延长' }))
    expect(onExtend).toHaveBeenCalledWith(90)
    await waitFor(() => {
      expect(screen.queryByLabelText('自定义延长分钟数')).not.toBeInTheDocument()
    })
  })
})

describe('SessionsPage dedicated toolbar, read-only hiding, and two-tier workbench', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('keeps PanelHeader identity-only, groups actions in toolbar, and renders 8/4 top tier with full-width max-h-96 LogViewer', async () => {
    const user = userEvent.setup()
    const session = makeSession({ status: 'unclaimed' })
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [session], total: 1 })
    const extendSpy = vi.spyOn(api, 'extendSession').mockResolvedValue(session)

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter initialEntries={['/sessions']}>
          <SessionsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const toolbar = await screen.findByRole('toolbar', { name: '实例操作工具栏' })
    const detailHeader = toolbar.previousElementSibling as HTMLElement
    expect(within(detailHeader).queryAllByRole('button')).toHaveLength(0)
    expect(within(detailHeader).getByText('sess-a100-01')).toBeInTheDocument()
    expect(within(detailHeader).getByText('NVIDIA A100-SXM4-40GB')).toBeInTheDocument()

    // Toolbar actions
    expect(within(toolbar).getByRole('button', { name: /刷新监控/ })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: /确认接管/ })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: /延长时长/ })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: /停止实例/ })).toBeInTheDocument()

    // Open extend popover from SessionsPage toolbar and trigger +30m
    await user.click(within(toolbar).getByRole('button', { name: /延长时长/ }))
    await user.click(await screen.findByRole('button', { name: '延长 30m' }))
    await waitFor(() => {
      expect(extendSpy).toHaveBeenCalledWith('sess-a100-01', { minutes: 30 })
    })

    // Top tier uses lg:col-span-8 for telemetry panel and lg:col-span-4 for 安全访问入口 panel
    const telemetryPanel = toolbar.parentElement as HTMLElement
    expect(telemetryPanel.className).toContain('lg:col-span-8')
    const accessHeading = screen.getByRole('heading', { name: '安全访问入口' })
    const accessPanel = accessHeading.closest('.lg\\:col-span-4')
    expect(accessPanel).not.toBeNull()

    // Bottom tier LogViewer sits outside top-tier grid with taller max-h-96 viewport
    const logRegion = screen.getByRole('log', { name: /实例日志/ })
    expect(logRegion.className).toContain('max-h-96')
    expect(telemetryPanel.contains(logRegion)).toBe(false)
  })

  it('displays only 刷新监控 and hides claim, extend, and stop controls for external and unknown-ownership sessions', async () => {
    for (const ownership of ['external', 'unknown'] as const) {
      const roSession = makeSession({
        id: `sess_${ownership}_01`,
        ownership,
        status: 'unclaimed',
      })
      vi.spyOn(api, 'getSessions').mockResolvedValueOnce({ items: [roSession], total: 1 })

      const { unmount } = render(
        <QueryClientProvider client={createTestQueryClient()}>
          <MemoryRouter initialEntries={['/sessions']}>
            <SessionsPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      const toolbar = await screen.findByRole('toolbar', { name: '实例操作工具栏' })
      expect(within(toolbar).getByRole('button', { name: /刷新监控/ })).toBeInTheDocument()
      expect(within(toolbar).queryByRole('button', { name: /确认接管/ })).not.toBeInTheDocument()
      expect(within(toolbar).queryByRole('button', { name: /延长时长/ })).not.toBeInTheDocument()
      expect(within(toolbar).queryByRole('button', { name: /停止实例/ })).not.toBeInTheDocument()
      expect(within(toolbar).getAllByRole('button')).toHaveLength(1)

      unmount()
    }
  })
})

describe('CurrentGpuStatusPanel compact footer row', () => {
  it('pairs compact 延长时长 popover trigger alongside 停止实例 in a single footer row', () => {
    const session = makeSession()

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>
          <CurrentGpuStatusPanel
            primarySession={session}
            vramUsedGb={28.4}
            vramTotalGb={40.0}
            provider="mock"
            isAccountConnected
            sessionsError={false}
            sessionsErr={null}
            sessionsFetching={false}
            onRetrySessions={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const extendTrigger = screen.getByRole('button', { name: /延长时长/ })
    const stopBtn = screen.getByRole('button', { name: /停止实例/ })
    expect(extendTrigger.parentElement).toBe(stopBtn.parentElement)
    expect(extendTrigger.parentElement?.className).toContain('flex')
    expect(screen.queryByRole('button', { name: '延长 30m' })).not.toBeInTheDocument()
  })
})
