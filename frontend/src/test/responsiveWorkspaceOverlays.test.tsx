import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { FinishedTaskDiagnosticsDrawer } from '@/components/scheduler/FinishedTaskDiagnosticsDrawer'
import {
  TemplateEditorDialog,
  type TemplateEditorState,
} from '@/components/templates/TemplateEditorDialog'
import { Button } from '@/components/ui/Button'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { DeployPage } from '@/pages/DeployPage'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { DEFAULT_SCHEDULER_DRAFT, useDraftStore } from '@/stores/draftStore'
import type { HistoryItem, Kind, PluginSchema, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function getClassTokens(el: Element | null | undefined): string[] {
  return (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
}

function renderRoute(ui: React.ReactElement, route: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/" element={ui} />
          <Route path="/scheduler" element={ui} />
          <Route path="/deploy" element={ui} />
          <Route path="/analytics" element={ui} />
          <Route path="/history" element={<div>history</div>} />
          <Route path="/sessions" element={<div>sessions</div>} />
          <Route path="/account" element={<div>account</div>} />
          <Route path="/settings" element={<div>settings</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function makeHistoryItem(): HistoryItem {
  return {
    task: {
      id: 'task_dash_mobile_01',
      account_id: 'acc_primary',
      policy: DEFAULT_SCHEDULER_DRAFT.policy,
      template_id: null,
      status: 'succeeded',
      created_at: '2026-12-31T21:43:00Z',
      deadline: '2026-12-31T22:43:00Z',
      next_attempt_at: null,
      attempts: 1,
      current_gpu: 'L4',
      session_id: 'sess_dash_mobile_01',
      error: null,
      finished_at: '2026-12-31T21:55:30Z',
    },
    session: {
      id: 'sess_dash_mobile_01',
      account_id: 'acc_primary',
      task_id: 'task_dash_mobile_01',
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
  }
}

function makeFinishedTask(): Task {
  return {
    id: 'task_diag_safe_01',
    account_id: 'acc_primary',
    policy: DEFAULT_SCHEDULER_DRAFT.policy,
    template_id: null,
    status: 'failed',
    created_at: '2026-12-31T20:00:00Z',
    deadline: '2026-12-31T21:00:00Z',
    next_attempt_at: null,
    attempts: 2,
    current_gpu: 'L4',
    session_id: null,
    error: 'capacity_exhausted',
    finished_at: '2026-12-31T20:10:00Z',
  }
}

describe('Mobile scheduler CTA bar, tablet lg split grids, and sticky policy panels', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    useDraftStore.getState().setSchedulerDraft(DEFAULT_SCHEDULER_DRAFT)
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('renders mobile sticky CTA bar above MobileBottomNav, syncs GPU summary, and triggers preflight & start', async () => {
    const user = userEvent.setup()
    const preflightSpy = vi.spyOn(api, 'preflightScheduler')
    const createSpy = vi.spyOn(api, 'createTask')

    renderRoute(<SchedulerPage />, '/scheduler')

    const mobileBar = await screen.findByTestId('mobile-scheduler-action-bar')
    const barClasses = getClassTokens(mobileBar)
    expect(barClasses).toContain('lg:hidden')
    expect(barClasses).toContain('fixed')
    expect(barClasses).toContain('z-30')
    expect(barClasses).toContain('bottom-[calc(54px+env(safe-area-inset-bottom,0px))]')

    const workspace = screen.getByTestId('immediate-task-workspace')
    expect(getClassTokens(workspace)).toContain('pb-20')
    expect(getClassTokens(workspace)).toContain('lg:pb-0')

    const summary = screen.getByTestId('mobile-scheduler-gpu-summary')
    expect(summary).toHaveTextContent('已选 3 个 GPU · L4 → A100 → H100')

    await user.click(within(mobileBar).getByRole('button', { name: /预检调度/ }))
    await waitFor(() => {
      expect(preflightSpy).toHaveBeenCalledTimes(1)
    })

    await user.click(within(mobileBar).getByRole('button', { name: /开始自动调度申请 GPU/ }))
    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1)
    })
  })

  it('uses lg:grid-cols-12 split panes and safe-area scroll-bounded sticky policy panels on Scheduler immediate & daily tabs', async () => {
    renderRoute(<SchedulerPage />, '/scheduler')

    const policyPanel = await screen.findByTestId('scheduler-policy-panel')
    const policyClasses = getClassTokens(policyPanel)
    expect(policyClasses).toContain('lg:sticky')
    expect(policyClasses).toContain('lg:top-[calc(4.5rem+env(safe-area-inset-top))]')
    expect(policyClasses).toContain('lg:max-h-[calc(100dvh-5rem-env(safe-area-inset-top))]')
    expect(policyClasses).toContain('lg:overflow-y-auto')

    const policyCol = policyPanel.parentElement as HTMLElement
    expect(getClassTokens(policyCol)).toContain('lg:col-span-5')
    const splitGrid = policyCol.parentElement as HTMLElement
    expect(getClassTokens(splitGrid)).toContain('lg:grid-cols-12')
  })

  it('uses lg:grid-cols-12 split pane and safe-area scroll-bounded sticky panel on DailyAutoScheduleView', async () => {
    renderRoute(<SchedulerPage />, '/scheduler?tab=daily')

    const dailyPolicyPanel = await screen.findByTestId('daily-schedule-policy-panel')
    const dailyClasses = getClassTokens(dailyPolicyPanel)
    expect(dailyClasses).toContain('lg:sticky')
    expect(dailyClasses).toContain('lg:top-[calc(4.5rem+env(safe-area-inset-top))]')
    expect(dailyClasses).toContain('lg:max-h-[calc(100dvh-5rem-env(safe-area-inset-top))]')
    expect(dailyClasses).toContain('lg:overflow-y-auto')

    const dailyCol = dailyPolicyPanel.parentElement as HTMLElement
    expect(getClassTokens(dailyCol)).toContain('lg:col-span-5')
    expect(getClassTokens(dailyCol.parentElement)).toContain('lg:grid-cols-12')
  })

  it('keeps lg:grid-cols-12 split grid on DeployPage', async () => {
    const { container } = renderRoute(<DeployPage />, '/deploy')
    await screen.findByText('应用部署')
    expect(container.querySelector('.lg\\:grid-cols-12')).not.toBeNull()
    expect(container.querySelectorAll('.lg\\:col-span-6')).toHaveLength(2)
  })
})

describe('Dashboard mobile history cards and Heatmap sticky weekday column', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('renders mobile stacked cards below md and desktop 6-column DataTable on md+ in DashboardPage', async () => {
    vi.spyOn(api, 'getHistory').mockResolvedValue({
      items: [makeHistoryItem()],
      total: 1,
    })

    renderRoute(<DashboardPage />, '/')

    const mobileCards = await screen.findByTestId('dashboard-history-mobile-cards')
    expect(getClassTokens(mobileCards)).toContain('md:hidden')
    expect(within(mobileCards).getByText('sess_dash_mobile_01')).toBeInTheDocument()
    expect(within(mobileCards).getByText('L4')).toBeInTheDocument()
    expect(within(mobileCards).getByText('已分配')).toBeInTheDocument()
    expect(within(mobileCards).getByText('45s')).toBeInTheDocument()
    expect(within(mobileCards).getByText('1.25 CU')).toBeInTheDocument()

    const table = screen.getByRole('table')
    const tableWrapper = table.parentElement as HTMLElement
    expect(getClassTokens(tableWrapper)).toContain('hidden')
    expect(getClassTokens(tableWrapper)).toContain('md:block')
  })

  it('pins the weekday label column with opaque surface background in WeekdayHourHeatmap', async () => {
    renderRoute(<AnalyticsPage />, '/analytics')

    const headerSpacer = await screen.findByTestId('heatmap-weekday-header-spacer')
    expect(getClassTokens(headerSpacer)).toEqual(
      expect.arrayContaining(['sticky', 'left-0', 'z-10', 'bg-bg-surface', 'pr-1']),
    )

    for (const dayLabel of ['周一', '周二', '周三', '周四', '周五', '周六', '周日']) {
      const labelEl = screen.getByText(dayLabel)
      expect(getClassTokens(labelEl)).toEqual(
        expect.arrayContaining(['sticky', 'left-0', 'z-10', 'bg-bg-surface', 'pr-1']),
      )
    }
  })
})

describe('Responsive overlays: FinishedTaskDiagnosticsDrawer safe-area and DialogContent sticky footer', () => {
  it('applies pt-safe and pb-safe on FinishedTaskDiagnosticsDrawer content', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <FinishedTaskDiagnosticsDrawer
          task={makeFinishedTask()}
          open
          onOpenChange={() => {}}
        />
      </QueryClientProvider>,
    )

    const drawerDialog = screen.getByRole('dialog')
    const classes = getClassTokens(drawerDialog)
    expect(classes).toContain('pt-safe')
    expect(classes).toContain('pb-safe')
  })

  it('renders DialogContent with fixed header, scrollable body, and optional sticky footer with pb-safe', () => {
    const { rerender } = render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent title="无页脚弹窗" description="向后兼容测试">
          <div>弹窗内容</div>
        </DialogContent>
      </Dialog>,
    )

    const dialog = screen.getByRole('dialog')
    expect(getClassTokens(dialog)).toEqual(
      expect.arrayContaining(['flex', 'max-h-[88dvh]', 'flex-col', 'overflow-hidden']),
    )
    expect(getClassTokens(screen.getByTestId('dialog-body'))).toEqual(
      expect.arrayContaining(['min-h-0', 'flex-1', 'overflow-y-auto']),
    )
    expect(screen.queryByTestId('dialog-footer')).not.toBeInTheDocument()

    rerender(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent
          title="带页脚弹窗"
          footer={<Button type="button">确定</Button>}
        >
          <div>可滚动表单内容</div>
        </DialogContent>
      </Dialog>,
    )

    const footer = screen.getByTestId('dialog-footer')
    expect(getClassTokens(footer)).toEqual(expect.arrayContaining(['shrink-0', 'pb-safe']))
    expect(within(footer).getByRole('button', { name: '确定' })).toBeInTheDocument()
  })

  it('renders TemplateEditorDialog actions in the sticky DialogContent footer and submits the form', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    const schemaByKind = new Map<Kind, PluginSchema>()
    const editor: TemplateEditorState = {
      name: '测试模板',
      kind: 'comfyui',
      params: {},
      rawJson: '{"port":8188}',
      plugin: null,
    }

    render(
      <TemplateEditorDialog
        open
        editor={editor}
        formErrors={{}}
        schemaByKind={schemaByKind}
        isSaving={false}
        onOpenChange={() => {}}
        onEditorChange={() => {}}
        onFormErrorsChange={() => {}}
        onSave={onSave}
      />,
    )

    const footer = screen.getByTestId('dialog-footer')
    const saveBtn = within(footer).getByRole('button', { name: '保存' })
    await user.click(saveBtn)

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1)
    })
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ name: '测试模板', kind: 'comfyui' }),
      }),
    )
  })
})
