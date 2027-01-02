import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { ApiError } from '@/api/client'
import { api } from '@/api/endpoints'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { SettingsPage } from '@/pages/SettingsPage'
import type { Session, Task } from '@/types/api'
import {
  installApiFetchMock,
  type ApiFetchMockHandle,
} from './fixtures/apiFetchMock'

function renderWithProviders(ui: React.ReactElement, initialEntries = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

function makeActiveTask(): Task {
  const iso = new Date().toISOString()
  return {
    id: 'task_active_01',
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
    status: 'requesting',
    created_at: iso,
    deadline: iso,
    next_attempt_at: null,
    attempts: 1,
    current_gpu: 'L4',
    session_id: null,
    error: null,
    finished_at: null,
  }
}

function makeUnclaimedSession(): Session {
  const iso = new Date().toISOString()
  return {
    id: 'sess_unclaimed_01',
    account_id: 'acc_primary',
    task_id: 'task_01',
    ownership: 'pilot',
    status: 'unclaimed',
    gpu: 'L4',
    region: 'us-central1',
    metrics: {
      source: 'mock',
      sampled_at: iso,
      gpu_name: 'NVIDIA L4',
      vram_total_mib: 23034,
      vram_used_mib: 1024,
      gpu_percent: 5,
      cpu_percent: 10,
      memory_percent: 20,
      disk_percent: 15,
    },
    rate: { source: 'estimated', cu_per_hour: 4.82, observed_at: iso },
    estimated_cu: 0.1,
    started_at: iso,
    uptime_seconds: 60,
    claim_by: iso,
    stop_at: iso,
    ended_at: null,
    watchdog: 'armed',
    access: 'private_tunnel',
  }
}

describe('SettingsPage allocation capability, lock state, and dirty controls', () => {
  let fetchHandle: ApiFetchMockHandle | null = null

  afterEach(() => {
    fetchHandle?.restore()
    fetchHandle = null
    vi.restoreAllMocks()
  })

  it('shows live Colab allocation copy and capability badge when colab_allow_allocate is true', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock({
      provider: 'colab',
      colabAllowAllocate: true,
      dashboardSession: null,
    })

    renderWithProviders(<SettingsPage />, ['/settings'])

    expect(
      await screen.findByText(
        'Colab 实时分配已启用：保存的调度与成本保护策略将应用于真实 GPU 分配与计费',
      ),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: '外观与系统' }))
    expect(await screen.findByText('GPU 分配能力')).toBeInTheDocument()
    expect(screen.getByText('实时分配已启用')).toBeInTheDocument()
  })

  it('shows read-only Colab copy and capability badge when colab_allow_allocate is false', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock({
      provider: 'colab',
      colabAllowAllocate: false,
      dashboardSession: null,
    })

    renderWithProviders(<SettingsPage />, ['/settings'])

    expect(
      await screen.findByText(
        'Colab 只读模式：保存设置仅更新本地调度策略与低余额告警阈值，不会触发真实 GPU 分配',
      ),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: '外观与系统' }))
    expect(await screen.findByText('只读模式（未启用分配）')).toBeInTheDocument()
  })

  it('renders platform concurrency limits as read-only summary rows instead of editable inputs', async () => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })

    renderWithProviders(<SettingsPage />, ['/settings'])

    expect(await screen.findByText('平台并发上限')).toBeInTheDocument()
    expect(screen.getByText('平台固定上限')).toBeInTheDocument()
    expect(screen.getByText('最大并发实例数：1')).toBeInTheDocument()
    expect(screen.getByText('最大并发调度数：1')).toBeInTheDocument()
    expect(screen.getByText('单账号单实例并发由后端强制约束')).toBeInTheDocument()
    expect(screen.queryByLabelText('最大并发实例数')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('最大并发调度数')).not.toBeInTheDocument()
  })

  it('locks all inputs and keeps sticky save bar hidden with upfront banner when an active task exists', async () => {
    fetchHandle = installApiFetchMock({
      dashboardTask: makeActiveTask(),
      dashboardSession: null,
    })

    renderWithProviders(<SettingsPage />, ['/settings'])

    expect(
      await screen.findByText(
        '当前存在进行中的调度任务：全部调度与成本保护配置已锁定，请等待任务结束后再修改。',
      ),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('默认运行时长（分钟）')).toBeDisabled()
    expect(screen.getByLabelText('单次消费上限（CU）')).toBeDisabled()
    expect(screen.getByLabelText('最低余额保护（CU）')).toBeDisabled()
    expect(screen.getByLabelText('未接管回收时间（分钟）')).toBeDisabled()
    expect(screen.getByRole('switch', { name: '部署失败自动释放实例' })).toBeDisabled()
    expect(screen.queryByTestId('policy-sticky-save-bar')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /保存设置/ })).not.toBeInTheDocument()
  })

  it('locks all inputs when a non-active session exists', async () => {
    fetchHandle = installApiFetchMock({
      dashboardTask: null,
      dashboardSession: makeUnclaimedSession(),
    })

    renderWithProviders(<SettingsPage />, ['/settings'])

    expect(
      await screen.findByText(
        '当前存在未结束的 GPU 会话：全部配置已锁定，需等待会话进入运行中或完全释放后再修改。',
      ),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('单次消费上限（CU）')).toBeDisabled()
    expect(screen.queryByTestId('policy-sticky-save-bar')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /保存设置/ })).not.toBeInTheDocument()
  })

  it('allows only raising max_session_cu during an active session with no active task', async () => {
    fetchHandle = installApiFetchMock({ dashboardTask: null })
    const user = userEvent.setup()

    renderWithProviders(<SettingsPage />, ['/settings'])

    expect(
      await screen.findByText(
        '当前存在运行中的 GPU 会话：仅允许调高「单次消费上限（CU）」，其余配置需等待会话结束后修改。',
      ),
    ).toBeInTheDocument()

    expect(screen.getByLabelText('默认运行时长（分钟）')).toBeDisabled()
    expect(screen.getByLabelText('最低余额保护（CU）')).toBeDisabled()
    expect(screen.getByLabelText('未接管回收时间（分钟）')).toBeDisabled()
    expect(screen.getByRole('switch', { name: '部署失败自动释放实例' })).toBeDisabled()

    const maxCuInput = screen.getByLabelText('单次消费上限（CU）')
    expect(maxCuInput).toBeEnabled()
    expect(screen.queryByTestId('policy-sticky-save-bar')).not.toBeInTheDocument()

    // Lowering max_session_cu shows sticky bar with Save disabled and hint
    await user.clear(maxCuInput)
    await user.type(maxCuInput, '20')
    const stickyBar = screen.getByTestId('policy-sticky-save-bar')
    expect(within(stickyBar).getByText('未保存更改')).toBeInTheDocument()
    expect(
      screen.getByText('会话运行中仅允许调高于当前值（当前 30 CU）'),
    ).toBeInTheDocument()
    expect(within(stickyBar).getByRole('button', { name: /保存设置/ })).toBeDisabled()

    // Raising max_session_cu enables Save and submits updated value
    await user.clear(maxCuInput)
    await user.type(maxCuInput, '45')
    const saveBtn = within(stickyBar).getByRole('button', { name: /保存设置/ })
    expect(saveBtn).toBeEnabled()

    await user.click(saveBtn)
    await waitFor(() => {
      const putReqs = fetchHandle!.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/settings',
      )
      expect(putReqs).toHaveLength(1)
      expect(putReqs[0].body).toMatchObject({ max_session_cu: 45 })
    })
    await waitFor(() => {
      expect(screen.queryByTestId('policy-sticky-save-bar')).not.toBeInTheDocument()
    })
  })

  it('shows sticky dirty-state save bar and policy tab dirty dot on edit, and dismisses both on Reset', async () => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const user = userEvent.setup()

    renderWithProviders(<SettingsPage />, ['/settings'])

    const reserveInput = await screen.findByLabelText('最低余额保护（CU）')

    expect(screen.queryByTestId('policy-sticky-save-bar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('policy-tab-dirty-dot')).not.toBeInTheDocument()
    expect(screen.queryByText('未保存更改')).not.toBeInTheDocument()

    await user.clear(reserveInput)
    await user.type(reserveInput, '80')

    const stickyBar = screen.getByTestId('policy-sticky-save-bar')
    expect(stickyBar).toBeInTheDocument()
    expect(stickyBar.className).toContain('sticky')
    expect(stickyBar.className).toContain('bottom-mobile-nav-offset')
    expect(stickyBar.className).toContain('lg:bottom-4')
    expect(within(stickyBar).getByText('未保存更改')).toBeInTheDocument()
    expect(screen.getByTestId('policy-tab-dirty-dot')).toBeInTheDocument()

    const resetBtn = within(stickyBar).getByRole('button', { name: /重置/ })
    const saveBtn = within(stickyBar).getByRole('button', { name: /保存设置/ })
    expect(resetBtn).toBeEnabled()
    expect(saveBtn).toBeEnabled()

    await user.click(resetBtn)

    expect(reserveInput).toHaveValue(50)
    expect(screen.queryByTestId('policy-sticky-save-bar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('policy-tab-dirty-dot')).not.toBeInTheDocument()
    expect(screen.queryByText('未保存更改')).not.toBeInTheDocument()
  })

  it('preserves unsaved policy draft across all 5 tabs and keeps the dirty dot visible on the policy tab', async () => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const user = userEvent.setup()

    const { container } = renderWithProviders(<SettingsPage />, ['/settings'])
    expect(container.firstElementChild?.className).toContain('mx-auto')
    expect(container.firstElementChild?.className).toContain('max-w-5xl')

    const reserveInput = await screen.findByLabelText('最低余额保护（CU）')
    await user.clear(reserveInput)
    await user.type(reserveInput, '95')

    expect(screen.getByTestId('policy-tab-dirty-dot')).toBeInTheDocument()
    expect(screen.getByTestId('policy-sticky-save-bar')).toBeInTheDocument()

    // Switch through security, account, telegram, and system tabs
    await user.click(screen.getByRole('tab', { name: '安全与 Passkey' }))
    expect(await screen.findByText('安全与 Passkey 管理')).toBeInTheDocument()
    expect(screen.getByTestId('policy-tab-dirty-dot')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Google 账号' }))
    expect(screen.getByTestId('policy-tab-dirty-dot')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Telegram 通知' }))
    expect(screen.getByTestId('policy-tab-dirty-dot')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: '外观与系统' }))
    expect(screen.getByTestId('policy-tab-dirty-dot')).toBeInTheDocument()

    // Return to policy tab: unsaved value and sticky save bar are preserved
    await user.click(screen.getByRole('tab', { name: '调度与策略' }))
    expect(await screen.findByLabelText('最低余额保护（CU）')).toHaveValue(95)
    expect(screen.getByTestId('policy-sticky-save-bar')).toBeInTheDocument()
  })

  it('activates policy tab and scrolls to #default-policy when navigating with hash from another tab query', async () => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const scrollIntoViewMock = vi.fn()
    const origScrollIntoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scrollIntoViewMock

    try {
      renderWithProviders(<SettingsPage />, ['/settings?tab=security#default-policy'])

      expect(await screen.findByText('默认 GPU 顺位与退避策略')).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: '调度与策略' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await waitFor(() => {
        expect(scrollIntoViewMock).toHaveBeenCalledWith({
          behavior: 'smooth',
          block: 'start',
        })
      })
    } finally {
      Element.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('shows a plain-language toast if a concurrent save race returns HTTP 409 conflict', async () => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
    vi.spyOn(api, 'updateSettings').mockRejectedValueOnce(
      new ApiError('conflict', 409, 'conflict', 'req_409'),
    )
    const user = userEvent.setup()

    renderWithProviders(<SettingsPage />, ['/settings'])

    const reserveInput = await screen.findByLabelText('最低余额保护（CU）')
    await user.clear(reserveInput)
    await user.type(reserveInput, '80')
    await user.click(screen.getByRole('button', { name: /保存设置/ }))

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith(
        '当前存在进行中的任务或运行实例，系统已拒绝本次保存。运行中仅允许调高「单次消费上限（CU）」，其余配置请等待结束后重试。',
      )
    })
  })

  it('scrolls to #default-policy on hash navigation and persists edited default GPU policy with live sync to /scheduler?tab=daily', async () => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const scrollIntoViewMock = vi.fn()
    const origScrollIntoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scrollIntoViewMock

    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false },
      },
    })

    try {
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/settings#default-policy']}>
            <Routes>
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/scheduler" element={<SchedulerPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      expect(await screen.findByText('默认 GPU 顺位与退避策略')).toBeInTheDocument()
      await waitFor(() => {
        expect(scrollIntoViewMock).toHaveBeenCalled()
      })

      // Initial priority rows P1..P3
      expect(screen.getByText('P1 · NVIDIA G4')).toBeInTheDocument()
      expect(screen.getByText('P2 · NVIDIA H100')).toBeInTheDocument()
      expect(screen.getByText('P3 · NVIDIA A100')).toBeInTheDocument()

      // Toggle off H100, add L4, and move L4 up above A100
      const gpuGroup = screen.getByRole('group', { name: '默认候选 GPU 列表' })
      await user.click(within(gpuGroup).getByRole('button', { name: 'H100' }))
      await user.click(within(gpuGroup).getByRole('button', { name: 'L4' }))
      await user.click(screen.getByRole('button', { name: '上移 L4' }))

      expect(screen.getByText('P1 · NVIDIA G4')).toBeInTheDocument()
      expect(screen.getByText('P2 · NVIDIA L4')).toBeInTheDocument()
      expect(screen.getByText('P3 · NVIDIA A100')).toBeInTheDocument()

      // Edit per-GPU min VRAM, global min VRAM, max wait, max CU/h, and retry backoff
      const l4VramInput = screen.getByLabelText('L4 最低显存 (GB)')
      await user.type(l4VramInput, '24')

      const maxWaitInput = screen.getByLabelText('最大等待时间（分钟）')
      await user.clear(maxWaitInput)
      await user.type(maxWaitInput, '90')

      const retryInitInput = screen.getByLabelText('初始重试间隔（秒）')
      await user.clear(retryInitInput)
      await user.type(retryInitInput, '30')

      const retryCapInput = screen.getByLabelText('最大退避上限（秒）')
      await user.clear(retryCapInput)
      await user.type(retryCapInput, '240')

      const retryMultInput = screen.getByLabelText('退避倍率')
      await user.clear(retryMultInput)
      await user.type(retryMultInput, '1.5')

      const maxRateInput = screen.getByLabelText('最高费率（CU/h）')
      await user.type(maxRateInput, '12.5')

      const globalVramInput = screen.getByLabelText('全局最低显存（GB）')
      await user.type(globalVramInput, '16')

      const saveBtn = screen.getByRole('button', { name: /保存设置/ })
      expect(saveBtn).toBeEnabled()
      await user.click(saveBtn)

      await waitFor(() => {
        const putReqs = fetchHandle!.requests.filter(
          (r) => r.method === 'PUT' && r.path === '/settings',
        )
        expect(putReqs).toHaveLength(1)
        expect(putReqs[0].body).toMatchObject({
          policy: {
            priority: [
              { gpu: 'G4', min_vram_mib: 0 },
              { gpu: 'L4', min_vram_mib: 24576 },
              { gpu: 'A100', min_vram_mib: 80000 },
            ],
            min_vram_mib: 16384,
            max_cu_per_hour: 12.5,
            max_wait_seconds: 5400,
            retry: {
              initial_seconds: 30,
              cap_seconds: 240,
              multiplier: 1.5,
              jitter_fraction: 0.2,
            },
          },
        })
      })

      // Render /scheduler?tab=daily sharing the same QueryClient -> immediately displays updated policy
      rerender(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter key="scheduler-after-save" initialEntries={['/scheduler?tab=daily']}>
            <Routes>
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/scheduler" element={<SchedulerPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      const inheritedCard = await screen.findByTestId('inherited-default-policy-card')
      expect(within(inheritedCard).getByText('G4 → L4 (≥24 GB) → A100 (≥78 GB)')).toBeInTheDocument()
      expect(within(inheritedCard).getByText('90 分钟')).toBeInTheDocument()
      expect(within(inheritedCard).getByText('30s → 240s · ×1.5')).toBeInTheDocument()
      expect(within(inheritedCard).getByText('≥ 16 GB')).toBeInTheDocument()
      expect(within(inheritedCard).getByText('12.5 CU/h')).toBeInTheDocument()
    } finally {
      Element.prototype.scrollIntoView = origScrollIntoView
    }
  })

  it('blocks saving with clear validation feedback when zero GPUs are selected', async () => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const user = userEvent.setup()

    renderWithProviders(<SettingsPage />, ['/settings'])

    const gpuGroup = await screen.findByRole('group', { name: '默认候选 GPU 列表' })
    await user.click(within(gpuGroup).getByRole('button', { name: 'G4' }))
    await user.click(within(gpuGroup).getByRole('button', { name: 'H100' }))
    await user.click(within(gpuGroup).getByRole('button', { name: 'A100' }))

    expect(screen.getByRole('alert')).toHaveTextContent(/请至少选择 1 个默认 GPU/)
    expect(screen.getByRole('button', { name: /保存设置/ })).toBeDisabled()

    const putReqs = fetchHandle.requests.filter(
      (r) => r.method === 'PUT' && r.path === '/settings',
    )
    expect(putReqs).toHaveLength(0)

    // Re-selecting a GPU clears the alert and re-enables Save
    await user.click(within(gpuGroup).getByRole('button', { name: 'T4' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /保存设置/ })).toBeEnabled()
  })

  it('disables all default GPU policy controls when an active task or session locks Settings', async () => {
    fetchHandle = installApiFetchMock({
      dashboardTask: null,
    })

    renderWithProviders(<SettingsPage />, ['/settings'])

    expect(await screen.findByText('当前已锁定')).toBeInTheDocument()
    const gpuGroup = screen.getByRole('group', { name: '默认候选 GPU 列表' })
    for (const gpu of ['G4', 'H100', 'A100', 'L4', 'T4']) {
      expect(within(gpuGroup).getByRole('button', { name: gpu })).toBeDisabled()
    }
    expect(screen.getByLabelText('G4 最低显存 (GB)')).toBeDisabled()
    expect(screen.getByRole('button', { name: '上移 H100' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下移 G4' })).toBeDisabled()
    expect(screen.getByLabelText('最大等待时间（分钟）')).toBeDisabled()
    expect(screen.getByLabelText('初始重试间隔（秒）')).toBeDisabled()
    expect(screen.getByLabelText('最大退避上限（秒）')).toBeDisabled()
    expect(screen.getByLabelText('退避倍率')).toBeDisabled()
    expect(screen.getByLabelText('最高费率（CU/h）')).toBeDisabled()
    expect(screen.getByLabelText('全局最低显存（GB）')).toBeDisabled()
  })
})
