import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { MobileBottomNav, MobileDrawer } from '@/components/layout/MobileNav'
import { Sidebar } from '@/components/layout/Sidebar'
import { ActiveTaskPanel } from '@/components/scheduler/ActiveTaskPanel'
import { FinishedTaskDiagnosticsDrawer } from '@/components/scheduler/FinishedTaskDiagnosticsDrawer'
import { Input, SelectField, Textarea } from '@/components/ui/Input'
import { SessionsPage } from '@/pages/SessionsPage'
import { useUiStore } from '@/stores/uiStore'
import type { AttemptRecord, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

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
})
