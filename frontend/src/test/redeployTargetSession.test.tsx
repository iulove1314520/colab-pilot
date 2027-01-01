import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { AppRoutes } from '@/App'
import { useDraftStore } from '@/stores/draftStore'
import type { Deployment, Session } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now()
  const isoNow = new Date(now).toISOString()
  return {
    id: '7f2a9c41',
    account_id: 'acc_primary',
    task_id: 'task_new_01',
    ownership: 'pilot',
    status: 'active',
    gpu: 'L4',
    region: 'us-central1',
    metrics: {
      source: 'mock',
      sampled_at: isoNow,
      gpu_name: 'NVIDIA L4',
      vram_total_mib: 23034,
      vram_used_mib: 1024,
      gpu_percent: 5,
      cpu_percent: 10,
      memory_percent: 15,
      disk_percent: 20,
    },
    rate: { source: 'estimated', cu_per_hour: 4.82, observed_at: isoNow },
    estimated_cu: 0.1,
    started_at: isoNow,
    uptime_seconds: 120,
    claim_by: null,
    stop_at: new Date(now + 120 * 60_000).toISOString(),
    ended_at: null,
    watchdog: 'armed',
    access: 'private_tunnel',
    ...overrides,
  }
}

function makeDeployment(overrides: Partial<Deployment> = {}): Deployment {
  const isoNow = new Date().toISOString()
  return {
    id: 'dep_hist_01',
    session_id: 'sess_old_released',
    template_id: 'tpl_comfyui',
    configuration: {
      name: 'ComfyUI 图像工作台',
      kind: 'comfyui',
      parameters: { port: 8188 },
      plugin: null,
    },
    status: 'succeeded',
    created_at: isoNow,
    finished_at: isoNow,
    error: null,
    stages: [],
    ...overrides,
  }
}

function renderDeployPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/deploy']}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Redeploy onto selected active session with target badge', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    localStorage.clear()
    useDraftStore.setState({
      deploySelectedSessionId: '',
      deploySelectedTemplateId: 'tpl_comfyui',
      deploySelectedKind: 'comfyui',
    })
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('shows inline amber target badge and redeploys onto selected active session when original session is released', async () => {
    const user = userEvent.setup()
    const replacement = makeSession({ id: '7f2a9c41', status: 'active', gpu: 'L4' })
    const historical = makeDeployment({ session_id: 'sess_old_released' })

    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [replacement], total: 1 })
    vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [historical], total: 1 })
    vi.spyOn(api, 'getLastDeployment').mockResolvedValue(historical)
    const redeploySpy = vi.spyOn(api, 'redeploy').mockResolvedValue({
      ...historical,
      id: 'dep_new_02',
      session_id: replacement.id,
      status: 'running',
      finished_at: null,
    })

    renderDeployPage()

    expect(
      await screen.findByText('原实例已释放 · 重部署将切换至 7f2a9c41 (L4)'),
    ).toBeInTheDocument()

    const redeployBtn = screen.getByRole('button', { name: '使用同配置重部署' })
    expect(redeployBtn).toBeEnabled()

    await user.click(redeployBtn)

    await waitFor(() => {
      expect(redeploySpy).toHaveBeenCalledWith('dep_hist_01', {
        session_id: '7f2a9c41',
      })
    })
  })

  it('disables redeploy and renders claim notice without auto-claiming when selected session is unclaimed', async () => {
    const unclaimed = makeSession({
      id: 'sess_unclaimed_02',
      status: 'unclaimed',
      claim_by: new Date(Date.now() + 10 * 60_000).toISOString(),
    })
    const historical = makeDeployment({ session_id: 'sess_old_released' })

    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [unclaimed], total: 1 })
    vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [historical], total: 1 })
    vi.spyOn(api, 'getLastDeployment').mockResolvedValue(historical)
    const claimSpy = vi.spyOn(api, 'claimSession')
    const redeploySpy = vi.spyOn(api, 'redeploy')

    renderDeployPage()

    expect(
      await screen.findByText(
        /原实例已释放，当前选中实例 sess_unclaimed_02 处于待接管状态，请先在上方配置面板接管实例后再重部署/,
      ),
    ).toBeInTheDocument()

    const redeployBtn = screen.getByRole('button', { name: '使用同配置重部署' })
    expect(redeployBtn).toBeDisabled()
    expect(claimSpy).not.toHaveBeenCalled()
    expect(redeploySpy).not.toHaveBeenCalled()
  })

  it('disables redeploy and renders scheduler guidance when no active claimed session exists', async () => {
    const historical = makeDeployment({ session_id: 'sess_old_released' })

    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [], total: 0 })
    vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [historical], total: 1 })
    vi.spyOn(api, 'getLastDeployment').mockResolvedValue(historical)

    renderDeployPage()

    expect(
      await screen.findByText(
        /原实例已释放且当前无可用的已接管运行实例，请前往「GPU 调度」页面申请并接管新实例后再重部署/,
      ),
    ).toBeInTheDocument()

    expect(screen.getByRole('button', { name: '使用同配置重部署' })).toBeDisabled()
  })

  it('redeploys onto still-active original session with no redirect badge and no body payload', async () => {
    const user = userEvent.setup()
    const activeOriginal = makeSession({ id: 'sess_still_alive', status: 'active', gpu: 'L4' })
    const historical = makeDeployment({ session_id: 'sess_still_alive' })

    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [activeOriginal], total: 1 })
    vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [historical], total: 1 })
    vi.spyOn(api, 'getLastDeployment').mockResolvedValue(historical)
    const redeploySpy = vi.spyOn(api, 'redeploy').mockResolvedValue({
      ...historical,
      id: 'dep_same_02',
      status: 'running',
      finished_at: null,
    })

    renderDeployPage()

    const redeployBtn = await screen.findByRole('button', { name: '使用同配置重部署' })
    expect(redeployBtn).toBeEnabled()
    expect(screen.queryByText(/原实例已释放/)).not.toBeInTheDocument()

    await user.click(redeployBtn)

    await waitFor(() => {
      expect(redeploySpy).toHaveBeenCalledWith('dep_hist_01', undefined)
    })
  })

  it('preserves active deployment and minimax_h3 disabled guards even when an active session is selected', async () => {
    const activeSession = makeSession({ id: '7f2a9c41', status: 'active', gpu: 'L4' })
    const runningDep = makeDeployment({ status: 'running', finished_at: null })

    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [activeSession], total: 1 })
    vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [runningDep], total: 1 })
    vi.spyOn(api, 'getLastDeployment').mockResolvedValue(runningDep)

    const { unmount } = renderDeployPage()
    const runningBtn = await screen.findByRole('button', { name: '使用同配置重部署' })
    expect(runningBtn).toBeDisabled()
    expect(screen.queryByText(/原实例已释放/)).not.toBeInTheDocument()
    unmount()

    const h3Dep = makeDeployment({
      status: 'succeeded',
      configuration: {
        name: 'MiniMax H3',
        kind: 'minimax_h3',
        parameters: {},
        plugin: null,
      },
    })
    vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [h3Dep], total: 1 })
    vi.spyOn(api, 'getLastDeployment').mockResolvedValue(h3Dep)

    renderDeployPage()
    const h3Btn = await screen.findByRole('button', { name: '使用同配置重部署' })
    expect(h3Btn).toBeDisabled()
    expect(screen.queryByText(/原实例已释放/)).not.toBeInTheDocument()
  })
})
