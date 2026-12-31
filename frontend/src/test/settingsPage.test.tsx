import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { ApiError } from '@/api/client'
import { api } from '@/api/endpoints'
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
    expect(screen.getByText('GPU 分配能力')).toBeInTheDocument()
    expect(screen.getByText('实时分配已启用')).toBeInTheDocument()
  })

  it('shows read-only Colab copy and capability badge when colab_allow_allocate is false', async () => {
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
    expect(screen.getByText('只读模式（未启用分配）')).toBeInTheDocument()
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

  it('locks all inputs and disables Save with upfront banner when an active task exists', async () => {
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
    expect(screen.getByRole('button', { name: /保存设置/ })).toBeDisabled()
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
    expect(screen.getByRole('button', { name: /保存设置/ })).toBeDisabled()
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
    const saveBtn = screen.getByRole('button', { name: /保存设置/ })
    expect(maxCuInput).toBeEnabled()
    expect(saveBtn).toBeDisabled()

    // Lowering max_session_cu keeps Save disabled and shows hint
    await user.clear(maxCuInput)
    await user.type(maxCuInput, '20')
    expect(screen.getByText('未保存更改')).toBeInTheDocument()
    expect(
      screen.getByText('会话运行中仅允许调高于当前值（当前 30 CU）'),
    ).toBeInTheDocument()
    expect(saveBtn).toBeDisabled()

    // Raising max_session_cu enables Save and submits updated value
    await user.clear(maxCuInput)
    await user.type(maxCuInput, '45')
    expect(saveBtn).toBeEnabled()

    await user.click(saveBtn)
    await waitFor(() => {
      const putReqs = fetchHandle!.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/settings',
      )
      expect(putReqs).toHaveLength(1)
      expect(putReqs[0].body).toMatchObject({ max_session_cu: 45 })
    })
  })

  it('tracks dirty state, enables Reset and Save when modified, and restores server values on Reset', async () => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const user = userEvent.setup()

    renderWithProviders(<SettingsPage />, ['/settings'])

    const reserveInput = await screen.findByLabelText('最低余额保护（CU）')
    const resetBtn = screen.getByRole('button', { name: /重置/ })
    const saveBtn = screen.getByRole('button', { name: /保存设置/ })

    expect(screen.queryByText('未保存更改')).not.toBeInTheDocument()
    expect(resetBtn).toBeDisabled()
    expect(saveBtn).toBeDisabled()

    await user.clear(reserveInput)
    await user.type(reserveInput, '80')

    expect(screen.getByText('未保存更改')).toBeInTheDocument()
    expect(resetBtn).toBeEnabled()
    expect(saveBtn).toBeEnabled()

    await user.click(resetBtn)

    expect(reserveInput).toHaveValue(50)
    expect(screen.queryByText('未保存更改')).not.toBeInTheDocument()
    expect(resetBtn).toBeDisabled()
    expect(saveBtn).toBeDisabled()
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
})
