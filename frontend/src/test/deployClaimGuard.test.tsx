import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { api } from '@/api/endpoints'
import { AppRoutes } from '@/App'
import { handleRealtimeEvent } from '@/hooks/useRealtimeConnection'
import { useDraftStore } from '@/stores/draftStore'
import type { EventType, Session } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeUnclaimedSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now()
  const isoNow = new Date(now).toISOString()
  return {
    id: 'sess_unclaimed_01',
    account_id: 'acc_primary',
    task_id: 'task_new_01',
    ownership: 'pilot',
    status: 'unclaimed',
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
    uptime_seconds: 12,
    claim_by: new Date(now + 14 * 60_000).toISOString(),
    stop_at: new Date(now + 120 * 60_000).toISOString(),
    ended_at: null,
    watchdog: 'armed',
    access: 'private_tunnel',
    ...overrides,
  }
}

function renderDeployPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/deploy']}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...rendered, queryClient }
}

describe('Pre-deploy claim guard and one-click claim flow', () => {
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

  it('shows inline amber claim banner, 需先接管实例 preview badge, and claim-and-deploy button labels for unclaimed sessions', async () => {
    const unclaimed = makeUnclaimedSession()
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [unclaimed], total: 1 })

    renderDeployPage()

    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    expect(
      await screen.findByText(/当前实例处于待接管状态，需先接管后才能部署（剩余接管时间 14 分钟）/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '立即接管' })).toBeEnabled()

    // Plan preview replaces green 可执行 with amber 需先接管实例
    expect(await screen.findByText('需先接管实例')).toBeInTheDocument()
    expect(screen.queryByText('可执行')).not.toBeInTheDocument()

    // Primary button reads 接管并开始模拟部署 in mock mode
    expect(screen.getByRole('button', { name: /接管并开始模拟部署/ })).toBeEnabled()

    // Modifying a field switches to explicit dirty-deploy actions with claim prefix
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '8288' } })
    expect(await screen.findByRole('button', { name: '接管、更新当前模板并部署' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '接管、另存为新模板并部署' })).toBeEnabled()
  })

  it('uses live Colab labels (接管并开始部署 / 接管、保存并开始部署) when provider is colab', async () => {
    fetchHandle.restore()
    fetchHandle = installApiFetchMock({ provider: 'colab' })

    const unclaimed = makeUnclaimedSession()
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [unclaimed], total: 1 })

    renderDeployPage()

    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /接管并开始部署/ })).toBeEnabled()

    fireEvent.change(screen.getByLabelText('port'), { target: { value: '8288' } })
    expect(await screen.findByRole('button', { name: '接管、更新当前模板并部署' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '接管、另存为新模板并部署' })).toBeEnabled()
  })

  it('claims inline via 立即接管, transitions session to 运行中, and dismisses the banner without leaving /deploy', async () => {
    const user = userEvent.setup()
    let currentSession = makeUnclaimedSession()

    vi.spyOn(api, 'getSessions').mockImplementation(async () => ({
      items: [currentSession],
      total: 1,
    }))
    const claimSpy = vi.spyOn(api, 'claimSession').mockImplementation(async () => {
      currentSession = { ...currentSession, status: 'active', claim_by: null }
      return currentSession
    })

    renderDeployPage()

    const claimBtn = await screen.findByRole('button', { name: '立即接管' })
    expect(await screen.findByText('需先接管实例')).toBeInTheDocument()

    await user.click(claimBtn)

    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('sess_unclaimed_01')
      expect(
        screen.queryByText(/当前实例处于待接管状态，需先接管后才能部署/),
      ).not.toBeInTheDocument()
      expect(screen.getByText('可执行')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^开始模拟部署$/ })).toBeEnabled()
    })
  })

  it('claims before saving dirty template and starting deployment on one-click deploy', async () => {
    const user = userEvent.setup()
    const callOrder: string[] = []
    let currentSession = makeUnclaimedSession()

    vi.spyOn(api, 'getSessions').mockImplementation(async () => ({
      items: [currentSession],
      total: 1,
    }))
    const claimSpy = vi.spyOn(api, 'claimSession').mockImplementation(async () => {
      callOrder.push('claim')
      currentSession = { ...currentSession, status: 'active', claim_by: null }
      return currentSession
    })
    const origUpdateTemplate = api.updateTemplate.bind(api)
    const updateSpy = vi
      .spyOn(api, 'updateTemplate')
      .mockImplementation(async (id, body) => {
        callOrder.push('save_template')
        return origUpdateTemplate(id, body)
      })
    const origCreateDeployment = api.createDeployment.bind(api)
    const deploySpy = vi.spyOn(api, 'createDeployment').mockImplementation(async (body) => {
      callOrder.push('create_deployment')
      return origCreateDeployment(body)
    })

    renderDeployPage()

    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '8333' } })

    const deployBtn = await screen.findByRole('button', { name: '接管、更新当前模板并部署' })
    await user.click(deployBtn)

    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('sess_unclaimed_01')
      expect(updateSpy).toHaveBeenCalledWith(
        'tpl_comfyui',
        expect.objectContaining({ parameters: { port: 8333 } }),
      )
      expect(deploySpy).toHaveBeenCalledWith({
        session_id: 'sess_unclaimed_01',
        template_id: 'tpl_comfyui',
      })
      expect(callOrder).toEqual(['claim', 'save_template', 'create_deployment'])
    })
  })

  it('aborts without creating orphan templates and shows localized Chinese toast when claim fails with 409 conflict', async () => {
    const user = userEvent.setup()
    const unclaimed = makeUnclaimedSession({
      claim_by: new Date(Date.now() - 60_000).toISOString(),
    })

    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [unclaimed], total: 1 })
    vi.spyOn(api, 'claimSession').mockRejectedValue(
      new ApiError('conflict', 409, 'conflict', 'req_409', null),
    )
    const createTplSpy = vi.spyOn(api, 'createTemplate')
    const updateTplSpy = vi.spyOn(api, 'updateTemplate')
    const deploySpy = vi.spyOn(api, 'createDeployment')
    const toastErrorSpy = vi.spyOn(toast, 'error')

    renderDeployPage()

    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    expect(
      await screen.findByText(/接管窗口已过期/),
    ).toBeInTheDocument()

    // Switch to custom config mode to verify zero orphan templates are created
    const tplSelect = screen.getByLabelText('配置来源 / 已保存模板')
    await user.selectOptions(tplSelect, '')
    const nameInput = await screen.findByLabelText(/新模板名称/)
    await user.type(nameInput, 'Should Not Be Created')

    const deployBtn = screen.getByRole('button', { name: /接管、保存并开始模拟部署/ })
    await user.click(deployBtn)

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalled()
    })

    expect(createTplSpy).not.toHaveBeenCalled()
    expect(updateTplSpy).not.toHaveBeenCalled()
    expect(deploySpy).not.toHaveBeenCalled()

    const errorMessage = String(toastErrorSpy.mock.calls[0]?.[0] ?? '')
    expect(errorMessage).not.toBe('conflict')
    expect(errorMessage).toContain('接管窗口已过期')
    expect(errorMessage).toContain('重新申请实例')
  })

  it('fetches GET /api/v1/deployments/last directly, skips GET /api/v1/deployments, and renders empty state when 404 maps to null', async () => {
    const baseFetchImpl = fetchHandle.fetchMock.getMockImplementation() as typeof fetch
    let lastDeploymentHits = 0
    fetchHandle.fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const pathname = new URL(url, 'http://localhost').pathname
      if (pathname === '/api/v1/deployments/last') {
        lastDeploymentHits += 1
        return new Response(
          JSON.stringify({ code: 'not_found', message: 'not_found', request_id: 'req_404' }),
          {
            status: 404,
            headers: { 'Content-Type': 'application/json', 'X-Request-ID': 'req_404' },
          },
        )
      }
      return baseFetchImpl(input, init)
    })

    renderDeployPage()

    expect(await screen.findByText('部署分阶段进度与实时日志')).toBeInTheDocument()
    expect(await screen.findByText('暂无部署记录')).toBeInTheDocument()

    expect(lastDeploymentHits).toBe(1)
    expect(
      fetchHandle.requests.filter((r) => r.method === 'GET' && r.path === '/deployments'),
    ).toHaveLength(0)
  })

  it('makes 1 deployment request on cold mount and 7 total refetches across 7 deployment.* WebSocket invalidations', async () => {
    const { queryClient } = renderDeployPage()

    expect(await screen.findByText('部署分阶段进度与实时日志')).toBeInTheDocument()
    await waitFor(() => {
      expect(
        fetchHandle.requests.filter((r) => r.method === 'GET' && r.path === '/deployments/last'),
      ).toHaveLength(1)
    })
    expect(
      fetchHandle.requests.filter((r) => r.method === 'GET' && r.path === '/deployments'),
    ).toHaveLength(0)

    const initialLastCount = fetchHandle.requests.filter(
      (r) => r.method === 'GET' && r.path === '/deployments/last',
    ).length
    expect(initialLastCount).toBe(1)

    const wsEventTypes: EventType[] = [
      'deployment.started',
      'deployment.updated',
      'deployment.updated',
      'deployment.updated',
      'deployment.updated',
      'deployment.updated',
      'deployment.succeeded',
    ]

    for (let i = 0; i < wsEventTypes.length; i += 1) {
      act(() => {
        handleRealtimeEvent(queryClient, {
          sequence: i + 1,
          type: wsEventTypes[i],
          at: new Date().toISOString(),
          resource_id: 'dep_hist_01',
          request_id: null,
          log: null,
        })
      })
      const expectedTotal = initialLastCount + i + 1
      await waitFor(() => {
        expect(
          fetchHandle.requests.filter((r) => r.method === 'GET' && r.path === '/deployments/last'),
        ).toHaveLength(expectedTotal)
      })
    }

    const totalDeploymentFetchesAfterMount =
      fetchHandle.requests.filter(
        (r) => r.method === 'GET' && (r.path === '/deployments' || r.path === '/deployments/last'),
      ).length - initialLastCount

    expect(totalDeploymentFetchesAfterMount).toBe(7)
    expect(
      fetchHandle.requests.filter((r) => r.method === 'GET' && r.path === '/deployments'),
    ).toHaveLength(0)
  })
})
