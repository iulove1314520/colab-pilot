import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { WeekdayHourHeatmap } from '@/components/analytics/WeekdayHourHeatmap'
import { AppShell } from '@/components/layout/AppShell'
import { MobileBottomNav, MobileDrawer } from '@/components/layout/MobileNav'
import { Sidebar } from '@/components/layout/Sidebar'
import { ActiveTaskPanel } from '@/components/scheduler/ActiveTaskPanel'
import { FinishedTaskDiagnosticsDrawer } from '@/components/scheduler/FinishedTaskDiagnosticsDrawer'
import { GpuPriorityQueuePanel } from '@/components/scheduler/GpuPriorityQueuePanel'
import { DefaultPolicyEditor } from '@/components/settings/DefaultPolicyEditor'
import { Button } from '@/components/ui/Button'
import { Input, SelectField, Textarea } from '@/components/ui/Input'
import { StaleDataBanner } from '@/components/ui/StateViews'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { HistoryPage } from '@/pages/HistoryPage'
import { SessionsPage } from '@/pages/SessionsPage'
import { useUiStore } from '@/stores/uiStore'
import type { AttemptRecord, Hardware, Policy, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

async function readLocalTextFile(relativePath: string): Promise<string> {
  const fsModuleId = 'node:fs'
  const fs = (await import(/* @vite-ignore */ fsModuleId)) as {
    readFileSync: (path: URL, encoding: 'utf8') => string
  }
  return fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

function renderWithProviders(ui: React.ReactElement, initialRoute = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task_a11y_01',
    account_id: 'acc_primary',
    policy: {
      priority: [{ gpu: 'L4', min_vram_mib: 0 }],
      min_vram_mib: 0,
      max_cu_per_hour: null,
      max_wait_seconds: 7200,
      retry: {
        initial_seconds: 60,
        cap_seconds: 180,
        multiplier: 2,
        jitter_fraction: 0.2,
      },
    },
    template_id: null,
    status: 'waiting',
    created_at: '2026-01-01T00:00:00Z',
    deadline: '2026-01-01T02:00:00Z',
    next_attempt_at: '2026-01-01T00:05:00Z',
    attempts: 15,
    current_gpu: 'L4',
    session_id: null,
    error: null,
    finished_at: null,
    ...overrides,
  }
}

function makeAttempt(index: number): AttemptRecord {
  return {
    id: `att_${index}`,
    task_id: 'task_a11y_01',
    number: index,
    gpu: 'L4',
    status: 'failed',
    error: 'capacity_exhausted',
    allocated_gpu: null,
    vram_mib: null,
    observed_count: null,
    next_attempt_at: null,
    started_at: '2026-01-01T00:00:00Z',
    finished_at: '2026-01-01T00:00:10Z',
  }
}

describe('Keyboard focus and accessibility controls', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    useUiStore.setState({ mobileDrawerOpen: false, sidebarCollapsed: false })
  })

  afterEach(() => {
    fetchHandle.restore()
    useUiStore.setState({ mobileDrawerOpen: false, sidebarCollapsed: false })
  })

  it('opens MobileDrawer as an accessible Radix dialog, dismisses on Escape, and restores focus to trigger', async () => {
    const user = userEvent.setup()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      renderWithProviders(
        <>
          <MobileBottomNav />
          <MobileDrawer />
        </>,
      )

      const triggerBtn = screen.getByRole('button', { name: '更多' })
      triggerBtn.focus()
      expect(triggerBtn).toHaveFocus()

      await user.keyboard('{Enter}')

      const dialog = await screen.findByRole('dialog', { name: 'Colab Pilot' })
      expect(dialog).toBeInTheDocument()
      expect(useUiStore.getState().mobileDrawerOpen).toBe(true)

      // Radix dialog should not emit missing Title / Description accessibility warnings
      const allWarnings = [
        ...warnSpy.mock.calls.flat(),
        ...errorSpy.mock.calls.flat(),
      ].join(' ')
      expect(allWarnings).not.toMatch(/DialogContent|DialogTitle|aria-describedby/i)

      // Escape dismisses the drawer and returns focus to the trigger button
      await user.keyboard('{Escape}')

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })
      expect(useUiStore.getState().mobileDrawerOpen).toBe(false)
      expect(triggerBtn).toHaveFocus()
    } finally {
      warnSpy.mockRestore()
      errorSpy.mockRestore()
    }
  })

  it('opens FinishedTaskDiagnosticsDrawer as an accessible Radix dialog, dismisses on Escape, and restores focus to trigger', async () => {
    const user = userEvent.setup()
    const task = makeTask({ status: 'succeeded', finished_at: '2026-01-01T00:10:00Z' })

    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            查看诊断详情
          </button>
          <FinishedTaskDiagnosticsDrawer task={task} open={open} onOpenChange={setOpen} />
        </>
      )
    }

    renderWithProviders(<Harness />)

    const triggerBtn = screen.getByRole('button', { name: '查看诊断详情' })
    triggerBtn.focus()
    expect(triggerBtn).toHaveFocus()

    await user.keyboard('{Enter}')

    const dialog = await screen.findByRole('dialog', { name: '调度任务诊断详情' })
    expect(dialog).toBeInTheDocument()

    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(triggerBtn).toHaveFocus()
  })

  it('preserves global :focus-visible outline on Input, Textarea, and SelectField', () => {
    render(
      <div>
        <Input aria-label="Text input" />
        <Textarea aria-label="Textarea input" />
        <SelectField aria-label="Select input">
          <option value="a">A</option>
        </SelectField>
      </div>,
    )

    const input = screen.getByLabelText('Text input')
    const textarea = screen.getByLabelText('Textarea input')
    const select = screen.getByLabelText('Select input')

    for (const control of [input, textarea, select]) {
      expect(control.className).not.toContain('focus:outline-none')
      expect(control.className).toContain('focus:border-accent')
    }
  })

  it('supports keyboard selection and aria-selected state on desktop session rows in SessionsPage', async () => {
    const user = userEvent.setup()
    renderWithProviders(<SessionsPage />, '/sessions')

    const table = await screen.findByRole('table')
    const tbody = table.querySelector('tbody')
    expect(tbody).not.toBeNull()

    const pilotBtn = within(tbody!).getByRole('button', { name: 'sess_pilot_01' })
    const extBtn = within(tbody!).getByRole('button', { name: 'sess_ext_02' })

    const pilotRow = pilotBtn.closest('tr')
    const extRow = extBtn.closest('tr')
    expect(pilotRow).toHaveAttribute('aria-selected', 'true')
    expect(extRow).toHaveAttribute('aria-selected', 'false')

    // Select external session via keyboard Enter
    extBtn.focus()
    expect(extBtn).toHaveFocus()
    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(extRow).toHaveAttribute('aria-selected', 'true')
      expect(pilotRow).toHaveAttribute('aria-selected', 'false')
      expect(screen.getByText('手动 SSH 映射（仅展示）')).toBeInTheDocument()
    })

    // Select pilot session back via keyboard Space
    pilotBtn.focus()
    await user.keyboard(' ')

    await waitFor(() => {
      expect(pilotRow).toHaveAttribute('aria-selected', 'true')
      expect(extRow).toHaveAttribute('aria-selected', 'false')
      expect(screen.getByText('模拟采样')).toBeInTheDocument()
    })
  })

  it('exposes accessible aria-labels and decorative icons on ActiveTaskPanel pagination buttons', async () => {
    const user = userEvent.setup()
    const attemptsSpy = vi
      .spyOn(api, 'getTaskAttempts')
      .mockImplementation(async (_id, limit = 10, offset = 0) => {
        const all = Array.from({ length: 15 }, (_, idx) => makeAttempt(idx + 1))
        return {
          items: all.slice(offset, offset + limit),
          total: all.length,
        }
      })

    try {
      renderWithProviders(
        <ActiveTaskPanel
          task={makeTask()}
          isTaskInFlight
          isPausing={false}
          isResuming={false}
          isCancelling={false}
          onPause={vi.fn()}
          onResume={vi.fn()}
          onCancel={vi.fn()}
        />,
      )

      const prevBtn = await screen.findByRole('button', { name: '上一页' })
      const nextBtn = screen.getByRole('button', { name: '下一页' })

      expect(prevBtn).toBeDisabled()
      expect(nextBtn).toBeEnabled()
      expect(prevBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
      expect(nextBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')

      await user.click(nextBtn)
      await waitFor(() => {
        expect(screen.getByText('2 / 2')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: '上一页' })).toBeEnabled()
        expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
      })
    } finally {
      attemptsSpy.mockRestore()
    }
  })

  it('exposes explicit aria-label on collapsed Sidebar links and omits it when expanded', () => {
    useUiStore.setState({ sidebarCollapsed: true })
    renderWithProviders(<Sidebar />)

    const collapsedOverviewLink = screen.getByRole('link', { name: '概览' })
    expect(collapsedOverviewLink).toHaveAttribute('aria-label', '概览')
    expect(screen.getByRole('link', { name: '系统设置' })).toHaveAttribute('aria-label', '系统设置')

    act(() => {
      useUiStore.setState({ sidebarCollapsed: false })
    })

    const expandedOverviewLink = screen.getByRole('link', { name: '概览' })
    expect(expandedOverviewLink).not.toHaveAttribute('aria-label')
  })

  it('defines motion duration/easing tokens and global prefers-reduced-motion rule in CSS', async () => {
    const tokensCss = await readLocalTextFile('../styles/tokens.css')
    const indexCss = await readLocalTextFile('../index.css')

    expect(tokensCss).toContain('--duration-fast:')
    expect(tokensCss).toContain('--duration-normal:')
    expect(tokensCss).toContain('--duration-slow:')
    expect(tokensCss).toContain('--ease-standard:')

    expect(indexCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/)
    expect(indexCss).toContain('animation-duration: 0.01ms !important;')
    expect(indexCss).toContain('animation-iteration-count: 1 !important;')
    expect(indexCss).toContain('transition-duration: 0.01ms !important;')
    expect(indexCss).toContain('scroll-behavior: auto !important;')
  })

  it('renders skip-to-main link as first Tab stop in AppShell and moves focus to #main-content', async () => {
    const user = userEvent.setup()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route index element={<h1>页面主内容</h1>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await user.tab()
    const skipLink = screen.getByRole('link', { name: '跳至主要内容' })
    expect(skipLink).toHaveFocus()
    expect(skipLink).toHaveAttribute('href', '#main-content')
    expect(skipLink.className).toContain('sr-only')
    expect(skipLink.className).toContain('focus:not-sr-only')

    await user.click(skipLink)
    const main = screen.getByRole('main')
    expect(main).toHaveAttribute('id', 'main-content')
    expect(main).toHaveAttribute('tabindex', '-1')
    expect(main).toHaveFocus()
  })

  it('exposes roving tabIndex, arrow/Home/End navigation, motion-reduce hover, and polite live bar in WeekdayHourHeatmap', async () => {
    renderWithProviders(<WeekdayHourHeatmap heatmapTimezone="Asia/Taipei" />)

    const mon0 = await screen.findByRole('button', { name: /^周一 Asia\/Taipei 00:00/ })
    const allCells = screen
      .getAllByRole('button')
      .filter((btn) =>
        /^周[一二三四五六日] Asia\/Taipei \d{2}:00/.test(btn.getAttribute('aria-label') ?? ''),
      )
    expect(allCells).toHaveLength(168)

    // Exactly one cell has tabIndex=0; all others have tabIndex=-1
    expect(allCells.filter((cell) => cell.tabIndex === 0)).toEqual([mon0])
    expect(allCells.filter((cell) => cell.tabIndex === -1)).toHaveLength(167)
    expect(mon0.className).toContain('motion-reduce:hover:scale-100')
    expect(mon0.className).toContain('motion-reduce:transition-none')

    // ArrowRight -> Mon 01:00
    mon0.focus()
    fireEvent.keyDown(mon0, { key: 'ArrowRight' })
    const mon1 = screen.getByRole('button', { name: /^周一 Asia\/Taipei 01:00/ })
    expect(mon1).toHaveFocus()
    expect(mon1.tabIndex).toBe(0)
    expect(mon0.tabIndex).toBe(-1)

    // ArrowDown -> Tue 01:00
    fireEvent.keyDown(mon1, { key: 'ArrowDown' })
    const tue1 = screen.getByRole('button', { name: /^周二 Asia\/Taipei 01:00/ })
    expect(tue1).toHaveFocus()
    expect(tue1.tabIndex).toBe(0)

    // End -> Tue 23:00, Home -> Tue 00:00
    fireEvent.keyDown(tue1, { key: 'End' })
    const tue23 = screen.getByRole('button', { name: /^周二 Asia\/Taipei 23:00/ })
    expect(tue23).toHaveFocus()
    fireEvent.keyDown(tue23, { key: 'Home' })
    const tue0 = screen.getByRole('button', { name: /^周二 Asia\/Taipei 00:00/ })
    expect(tue0).toHaveFocus()

    // ArrowUp -> Mon 00:00, ArrowLeft stays clamped at Mon 00:00
    fireEvent.keyDown(tue0, { key: 'ArrowUp' })
    expect(mon0).toHaveFocus()
    fireEvent.keyDown(mon0, { key: 'ArrowLeft' })
    expect(mon0).toHaveFocus()

    // Live region announces active cell metrics
    const liveBar = screen.getByText(/00:00 - 00:59/).closest('[aria-live]')
    expect(liveBar).toHaveAttribute('aria-live', 'polite')
    expect(liveBar).toHaveAttribute('aria-atomic', 'true')
  })

  it('preserves visible focus indicators on VRAM NumberInput controls in GpuPriorityQueuePanel and DefaultPolicyEditor', () => {
    const policy: Policy = {
      priority: [{ gpu: 'A100', min_vram_mib: 40960 }],
      min_vram_mib: 0,
      max_cu_per_hour: null,
      max_wait_seconds: 7200,
      retry: { initial_seconds: 60, cap_seconds: 180, multiplier: 2, jitter_fraction: 0.2 },
    }
    const hwByGpu = new Map<Hardware['gpu'], Hardware>()

    render(
      <div>
        <GpuPriorityQueuePanel
          priority={policy.priority}
          hwByGpu={hwByGpu}
          onMovePriority={vi.fn()}
          onReorderPriority={vi.fn()}
          onUpdateMinVram={vi.fn()}
        />
        <DefaultPolicyEditor policy={policy} onChange={vi.fn()} />
      </div>,
    )

    const vramInputs = screen.getAllByLabelText('A100 最低显存 (GB)')
    expect(vramInputs).toHaveLength(2)
    for (const input of vramInputs) {
      expect(input.className).not.toContain('focus:outline-none')
      const wrapper = input.parentElement
      expect(wrapper).not.toBeNull()
      expect(wrapper!.className).toContain('focus-within:outline-2')
      expect(wrapper!.className).toContain('focus-within:outline-accent')
    }
  })

  it('sets aria-busy on loading Button and omits it when idle', () => {
    const { rerender } = render(<Button loading>提交中</Button>)
    const btn = screen.getByRole('button', { name: '提交中' })
    expect(btn).toHaveAttribute('aria-busy', 'true')
    expect(btn).toBeDisabled()

    rerender(<Button loading={false}>提交</Button>)
    const idleBtn = screen.getByRole('button', { name: '提交' })
    expect(idleBtn).not.toHaveAttribute('aria-busy')
    expect(idleBtn).toBeEnabled()
  })

  it('renders StaleDataBanner with role="status", aria-live="polite", and aria-hidden clock icon', () => {
    const staleIso = new Date(Date.now() - 5 * 60_000).toISOString()
    render(<StaleDataBanner updatedAt={staleIso} onRefresh={vi.fn()} isFetching={false} />)

    const banner = screen.getByRole('status')
    expect(banner).toHaveAttribute('aria-live', 'polite')
    expect(banner).toHaveTextContent('当前页面数据可能已过期')
    const icon = banner.querySelector('svg')
    expect(icon).toHaveAttribute('aria-hidden', 'true')
  })

  it('renders uniform muted unavailable KPI placeholders and full-page ErrorState on AnalyticsPage and HistoryPage', async () => {
    const analyticsSpy = vi
      .spyOn(api, 'getAnalytics')
      .mockResolvedValue({ items: [], total: 0 })

    const { unmount } = renderWithProviders(<AnalyticsPage />, '/analytics')
    expect(await screen.findByText('已知实测消费')).toBeInTheDocument()

    const placeholders = screen.getAllByLabelText('暂无数据')
    expect(placeholders).toHaveLength(4)
    for (const el of placeholders) {
      expect(el).toHaveTextContent('—')
      expect(el.className).toContain('text-text-tertiary')
    }
    expect(screen.queryByText('0.0 h')).not.toBeInTheDocument()
    unmount()

    // Full-page ErrorState when all primary analytics queries fail
    analyticsSpy.mockRejectedValue(new Error('Analytics backend down'))
    const analyticsErrView = renderWithProviders(<AnalyticsPage />, '/analytics')
    expect(await screen.findByText('数据分析加载失败')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Analytics backend down')
    analyticsErrView.unmount()
    analyticsSpy.mockRestore()

    // Full-page ErrorState on HistoryPage when initial request fails
    const historySpy = vi
      .spyOn(api, 'getHistory')
      .mockRejectedValue(new Error('History backend down'))
    renderWithProviders(<HistoryPage />, '/history')
    expect(await screen.findByText('运行历史加载失败')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('History backend down')
    historySpy.mockRestore()
  })
})
