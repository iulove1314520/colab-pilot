import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { HistoryPage } from '@/pages/HistoryPage'
import { DEFAULT_SCHEDULER_DRAFT, useDraftStore } from '@/stores/draftStore'
import type { Bucket, HistoryItem } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function getClassTokens(el: Element | null | undefined): string[] {
  return (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
}

function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="location-probe">{loc.pathname}</div>
}

function renderWithProviders(ui: React.ReactElement, route: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <LocationProbe />
        <Routes>
          <Route path="/history" element={ui} />
          <Route path="/analytics" element={ui} />
          <Route path="/scheduler" element={<div>Scheduler Target</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function makeHistoryItem(overrides: Partial<HistoryItem> = {}): HistoryItem {
  return {
    task: {
      id: 'task_3e9b371b9c7e4a09a1b2c3d4e5f60718',
      account_id: 'acc_primary',
      policy: {
        priority: [
          { gpu: 'L4', min_vram_mib: 0 },
          { gpu: 'T4', min_vram_mib: 0 },
        ],
        min_vram_mib: 0,
        max_cu_per_hour: 5,
        max_wait_seconds: 1800,
        retry: {
          initial_seconds: 60,
          cap_seconds: 180,
          multiplier: 2,
          jitter_fraction: 0.2,
        },
      },
      template_id: 'tpl_comfyui',
      status: 'succeeded',
      created_at: '2026-12-31T21:43:00Z',
      deadline: '2026-12-31T22:43:00Z',
      next_attempt_at: null,
      attempts: 1,
      current_gpu: 'L4',
      session_id: 'sess_3e9b371b9c7e4a09a1b2c3d4e5f60718',
      error: null,
      finished_at: '2026-12-31T21:55:30Z',
    },
    session: {
      id: 'sess_3e9b371b9c7e4a09a1b2c3d4e5f60718',
      account_id: 'acc_primary',
      task_id: 'task_3e9b371b9c7e4a09a1b2c3d4e5f60718',
      ownership: 'pilot',
      status: 'released',
      gpu: 'L4',
      region: 'us-central1',
      started_at: '2026-12-31T21:43:00Z',
      ended_at: '2026-12-31T21:55:30Z',
      uptime_seconds: 750,
      claim_by: null,
      stop_at: null,
      watchdog: 'unavailable',
      rate: { cu_per_hour: 1.96, source: 'estimated', observed_at: null },
      estimated_cu: 0.41,
      access: 'private_tunnel',
      metrics: {
        gpu_name: 'NVIDIA L4',
        gpu_percent: null,
        vram_used_mib: null,
        vram_total_mib: null,
        cpu_percent: null,
        memory_percent: null,
        disk_percent: null,
        source: 'unavailable',
        sampled_at: null,
      },
    },
    wait_seconds: 45,
    measured_cu: 1.25,
    ...overrides,
  }
}

describe('HistoryPage responsive desktop table & mobile cards', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    useDraftStore.getState().setSchedulerDraft(DEFAULT_SCHEDULER_DRAFT)
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('hides the desktop table below md with nowrap headers/cells and renders stacked mobile cards with onInspect and onReapply actions', async () => {
    const user = userEvent.setup()
    const item = makeHistoryItem()

    vi.spyOn(api, 'getHistory').mockResolvedValue({
      items: [item],
      total: 1,
    })
    const logsSpy = vi.spyOn(api, 'getSessionLogs').mockResolvedValue({
      items: [
        {
          id: 'log_1',
          resource_id: item.session!.id,
          at: '2026-12-31T21:44:00Z',
          level: 'info',
          message: 'Mobile inspect log line',
          gpu: 'L4',
          code: null,
        },
      ],
      total: 1,
    })

    renderWithProviders(<HistoryPage />, '/history')

    // 1. Desktop table wrapper is hidden below md and has nowrap headers & numeric cells
    const table = await screen.findByRole('table')
    const desktopWrapper = table.parentElement as HTMLElement
    expect(getClassTokens(desktopWrapper)).toEqual(
      expect.arrayContaining(['hidden', 'overflow-x-auto', 'md:block']),
    )

    const headers = within(table).getAllByRole('columnheader')
    expect(headers).toHaveLength(8)
    for (const th of headers) {
      expect(getClassTokens(th)).toContain('whitespace-nowrap')
    }

    const firstRowCells = within(table).getAllByRole('cell')
    // Columns 1..7 (GPU, 状态, 等待时长, 运行时长, 实测消费, 时间, 操作) have whitespace-nowrap
    for (let i = 1; i < firstRowCells.length; i += 1) {
      expect(getClassTokens(firstRowCells[i])).toContain('whitespace-nowrap')
    }

    // 2. Mobile cards container is md:hidden and displays truncated ID, region, badges, and all metrics
    const mobileList = screen.getByTestId('history-mobile-cards')
    expect(getClassTokens(mobileList)).toContain('md:hidden')

    const cards = within(mobileList).getAllByRole('article')
    expect(cards).toHaveLength(1)
    const card = cards[0]

    const idEl = within(card).getByText(item.session!.id)
    expect(idEl).not.toHaveAttribute('title')
    expect(idEl).toHaveAttribute('tabindex', '0')
    expect(getClassTokens(idEl)).toContain('truncate')
    expect(getClassTokens(idEl.parentElement)).toContain('min-w-0')

    expect(within(card).getByText('us-central1')).toBeInTheDocument()
    expect(within(card).getByText('L4')).toBeInTheDocument()
    expect(within(card).getByText('已分配')).toBeInTheDocument()

    expect(within(card).getByText('等待时长')).toBeInTheDocument()
    expect(within(card).getByText('45s')).toBeInTheDocument()
    expect(within(card).getByText('运行时长')).toBeInTheDocument()
    expect(within(card).getByText('12m 30s')).toBeInTheDocument()
    expect(within(card).getByText('实测消费')).toBeInTheDocument()
    expect(within(card).getByText('1.25 CU')).toBeInTheDocument()
    expect(within(card).getByText('时间')).toBeInTheDocument()

    // 3. Clicking 日志 on mobile card invokes onInspect and opens log dialog
    const inspectBtn = within(card).getByRole('button', { name: /日志/ })
    await user.click(inspectBtn)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(`历史日志 · ${item.session!.id}`)).toBeInTheDocument()
    expect(await within(dialog).findByText('Mobile inspect log line')).toBeInTheDocument()
    expect(logsSpy).toHaveBeenCalledWith(item.session!.id, 100)

    // Close dialog before clicking 重新申请
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    // 4. Clicking 重新申请 on mobile card invokes onReapply, saves draft, and navigates to /scheduler
    const reapplyBtn = within(card).getByRole('button', { name: /重新申请/ })
    await user.click(reapplyBtn)

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/scheduler')
    })
    const draft = useDraftStore.getState().schedulerDraft
    expect(draft).toMatchObject({
      mode: 'priority',
      accountId: 'acc_primary',
      templateId: 'tpl_comfyui',
      policy: item.task.policy,
    })
  })
})

describe('AnalyticsPage responsive GPU breakdown table & mobile cards', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('hides the GPU desktop table below md with nowrap headers/cells and renders all 7 GPU metrics in mobile cards', async () => {
    const gpuRows: Bucket[] = [
      {
        key: 'A100',
        requests: 12,
        successes: 9,
        success_ratio: 0.75,
        average_wait_seconds: 135,
        runtime_seconds: 14400,
        estimated_cu: 18.0,
        measured_cu: 15.0,
      },
      {
        key: 'T4',
        requests: 4,
        successes: 2,
        success_ratio: null,
        average_wait_seconds: null,
        runtime_seconds: null,
        estimated_cu: null,
        measured_cu: null,
      },
    ]

    const realGetAnalytics = api.getAnalytics.bind(api)
    vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'gpu') {
        return Promise.resolve({ items: gpuRows, total: gpuRows.length })
      }
      return realGetAnalytics(params)
    })

    renderWithProviders(<AnalyticsPage />, '/analytics')

    // 1. Desktop table wrapper is hidden below md and all headers & cells have whitespace-nowrap
    const table = await screen.findByRole('table')
    const desktopWrapper = table.parentElement as HTMLElement
    expect(getClassTokens(desktopWrapper)).toEqual(
      expect.arrayContaining(['hidden', 'overflow-x-auto', 'md:block']),
    )

    const headers = within(table).getAllByRole('columnheader')
    expect(headers).toHaveLength(7)
    for (const th of headers) {
      expect(getClassTokens(th)).toContain('whitespace-nowrap')
    }

    const cells = within(table).getAllByRole('cell')
    for (const td of cells) {
      expect(getClassTokens(td)).toContain('whitespace-nowrap')
    }

    // 2. Mobile GPU cards container is md:hidden and renders all 7 metrics per GPU
    const mobileCards = screen.getByTestId('analytics-gpu-mobile-cards')
    expect(getClassTokens(mobileCards)).toContain('md:hidden')

    const cards = within(mobileCards).getAllByRole('article')
    expect(cards).toHaveLength(2)

    // Card 1: A100 with measured CU (100% share since T4 has null measured_cu)
    const a100Card = cards[0]
    expect(within(a100Card).getByText('NVIDIA A100')).toBeInTheDocument()
    expect(within(a100Card).getByText('申请成功率')).toBeInTheDocument()
    expect(within(a100Card).getByText('75.0%')).toBeInTheDocument()
    expect(within(a100Card).getByText('消费占比')).toBeInTheDocument()
    expect(within(a100Card).getByText('100.0%')).toBeInTheDocument()
    expect(within(a100Card).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    expect(within(a100Card).getByText('实测消费')).toBeInTheDocument()
    expect(within(a100Card).getByText('15.00 CU')).toBeInTheDocument()
    expect(within(a100Card).getByText('平均等待')).toBeInTheDocument()
    expect(within(a100Card).getByText('2m 15s')).toBeInTheDocument()
    expect(within(a100Card).getByText('运行时长')).toBeInTheDocument()
    expect(within(a100Card).getByText('4.0 h')).toBeInTheDocument()
    expect(within(a100Card).getByText('样本数')).toBeInTheDocument()
    expect(within(a100Card).getByText('12')).toBeInTheDocument()

    // Card 2: T4 with null optional metrics renders fallback labels without progressbar
    const t4Card = cards[1]
    expect(within(t4Card).getByText('NVIDIA T4')).toBeInTheDocument()
    expect(within(t4Card).getByText('申请成功率')).toBeInTheDocument()
    expect(within(t4Card).getByText('消费占比')).toBeInTheDocument()
    expect(within(t4Card).queryByRole('progressbar')).not.toBeInTheDocument()
    expect(within(t4Card).getAllByText('不可用')).toHaveLength(3)
    expect(within(t4Card).getAllByText('--')).toHaveLength(2)
    expect(within(t4Card).getByText('样本数')).toBeInTheDocument()
    expect(within(t4Card).getByText('4')).toBeInTheDocument()
  })
})
