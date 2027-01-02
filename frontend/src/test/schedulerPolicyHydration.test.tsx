import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { api } from '@/api/endpoints'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { SettingsPage } from '@/pages/SettingsPage'
import {
  DEFAULT_POLICY,
  DEFAULT_SCHEDULER_DRAFT,
  useDraftStore,
} from '@/stores/draftStore'
import type { Policy } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

const STORAGE_KEY = 'colab-pilot-non-sensitive-drafts-v3'

function renderAppRoutes(initialEntries: string[] = ['/scheduler']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/scheduler" element={<SchedulerPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...view, queryClient }
}

function resetDraftStoreState() {
  localStorage.removeItem(STORAGE_KEY)
  useDraftStore.setState({
    schedulerDraft: DEFAULT_SCHEDULER_DRAFT,
    policySource: 'system',
    lastSubmittedScheduler: null,
    deploySelectedSessionId: '',
    deploySelectedTemplateId: '',
    deploySelectedKind: '',
  })
}

describe('draftStore legacy v3 migration and policy reset', () => {
  afterEach(() => {
    resetDraftStoreState()
  })

  it('migrates legacy v3 draft matching DEFAULT_POLICY byte-for-byte as system inherited while preserving account and template', async () => {
    const legacyPayload = {
      state: {
        schedulerDraft: {
          mode: 'priority',
          accountId: 'acc_legacy_01',
          templateId: 'tpl_comfyui',
          policy: DEFAULT_POLICY,
        },
        lastSubmittedScheduler: null,
      },
      version: 0,
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(legacyPayload))

    await useDraftStore.persist.rehydrate()

    const state = useDraftStore.getState()
    expect(state.policySource).toBe('system')
    expect(state.schedulerDraft.accountId).toBe('acc_legacy_01')
    expect(state.schedulerDraft.templateId).toBe('tpl_comfyui')
  })

  it('migrates legacy v3 draft with customized policy fields as custom override', async () => {
    const customPolicy: Policy = {
      ...DEFAULT_POLICY,
      max_wait_seconds: 3600,
    }
    const legacyPayload = {
      state: {
        schedulerDraft: {
          mode: 'priority',
          accountId: 'acc_legacy_02',
          templateId: 'tpl_clean',
          policy: customPolicy,
        },
        lastSubmittedScheduler: null,
      },
      version: 0,
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(legacyPayload))

    await useDraftStore.persist.rehydrate()

    const state = useDraftStore.getState()
    expect(state.policySource).toBe('custom')
    expect(state.schedulerDraft.policy.max_wait_seconds).toBe(3600)
    expect(state.schedulerDraft.accountId).toBe('acc_legacy_02')
    expect(state.schedulerDraft.templateId).toBe('tpl_clean')
  })

  it('preserves policySource when updating accountId or templateId, and resets only policy and mode on resetSchedulerPolicyToSystem', () => {
    useDraftStore.getState().updateSchedulerDraft({
      accountId: 'acc_primary',
      templateId: 'tpl_comfyui',
    })
    expect(useDraftStore.getState().policySource).toBe('system')

    useDraftStore.getState().updateSchedulerPolicy({ max_wait_seconds: 1800 })
    expect(useDraftStore.getState().policySource).toBe('custom')

    const systemPolicy: Policy = {
      priority: [{ gpu: 'H100', min_vram_mib: 0 }],
      min_vram_mib: 16384,
      max_cu_per_hour: 12.5,
      max_wait_seconds: 5400,
      retry: {
        initial_seconds: 30,
        cap_seconds: 120,
        multiplier: 1.5,
        jitter_fraction: 0.2,
      },
    }
    useDraftStore.getState().resetSchedulerPolicyToSystem(systemPolicy)

    const next = useDraftStore.getState()
    expect(next.policySource).toBe('system')
    expect(next.schedulerDraft.mode).toBe('single')
    expect(next.schedulerDraft.policy).toEqual(systemPolicy)
    expect(next.schedulerDraft.accountId).toBe('acc_primary')
    expect(next.schedulerDraft.templateId).toBe('tpl_comfyui')
  })
})

describe('SchedulerPage policy hydration, override state, and reset', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    resetDraftStoreState()
  })

  afterEach(() => {
    fetchHandle.restore()
    resetDraftStoreState()
    vi.restoreAllMocks()
  })

  it('hydrates unedited instant scheduler policy from GET /api/v1/settings and submits the hydrated chain', async () => {
    const user = userEvent.setup()
    const createSpy = vi.spyOn(api, 'createTask')

    renderAppRoutes(['/scheduler'])

    const strip = await screen.findByTestId('scheduler-policy-source-strip')
    expect(within(strip).getByText('已继承系统默认策略')).toBeInTheDocument()
    const settingsLink = within(strip).getByRole('link', { name: /前往系统设置/ })
    expect(settingsLink).toHaveAttribute('href', '/settings#default-policy')
    expect(screen.queryByRole('button', { name: /恢复系统默认/ })).not.toBeInTheDocument()

    // Priority queue displays backend Settings default: G4 -> H100 -> A100 (≥78 GB), NOT hardcoded L4
    expect(await screen.findByLabelText('G4 最低显存 (GB)')).toBeInTheDocument()
    expect(screen.getByLabelText('H100 最低显存 (GB)')).toBeInTheDocument()
    expect(screen.getByLabelText('A100 最低显存 (GB)')).toHaveValue(78)
    expect(screen.queryByLabelText('L4 最低显存 (GB)')).not.toBeInTheDocument()

    // Changing template alone does NOT mark policy as customized
    const tplSelect = screen.getByLabelText('申请成功后自动部署模板')
    await user.selectOptions(tplSelect, 'tpl_comfyui')
    expect(within(strip).getByText('已继承系统默认策略')).toBeInTheDocument()
    expect(useDraftStore.getState().policySource).toBe('system')

    // Submitting dispatches the hydrated G4 -> H100 -> A100 policy
    const policyPanel = screen.getByTestId('scheduler-policy-panel')
    await user.click(within(policyPanel).getByRole('button', { name: /开始自动调度申请 GPU/ }))

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1)
    })
    expect(createSpy.mock.calls[0][0].policy?.priority).toEqual([
      { gpu: 'G4', min_vram_mib: 0 },
      { gpu: 'H100', min_vram_mib: 0 },
      { gpu: 'A100', min_vram_mib: 80000 },
    ])
    // Submitting an inherited policy keeps policySource as system
    expect(useDraftStore.getState().policySource).toBe('system')
  })

  it('switches to custom override on policy edit, preserves across reload, and resets via one-click button without clearing account or template', async () => {
    const user = userEvent.setup()

    renderAppRoutes(['/scheduler'])

    const tplSelect = await screen.findByLabelText('申请成功后自动部署模板')
    await user.selectOptions(tplSelect, 'tpl_comfyui')
    await screen.findByLabelText('G4 最低显存 (GB)')

    // Edit wait time via preset (30 分钟) -> switches to custom override while keeping hydrated G4 -> H100 -> A100
    await user.click(screen.getByRole('button', { name: '30 分钟' }))

    const strip = screen.getByTestId('scheduler-policy-source-strip')
    expect(within(strip).getByText('已自定义覆盖')).toBeInTheDocument()
    expect(within(strip).getByText('系统默认：G4 → H100 → A100')).toBeInTheDocument()
    expect(useDraftStore.getState().policySource).toBe('custom')
    expect(useDraftStore.getState().schedulerDraft.policy.priority.map((c) => c.gpu)).toEqual([
      'G4',
      'H100',
      'A100',
    ])
    expect(useDraftStore.getState().schedulerDraft.policy.max_wait_seconds).toBe(1800)

    // Switch to single GPU mode and verify custom state
    await user.click(screen.getByRole('button', { name: '单 GPU 模式' }))
    expect(useDraftStore.getState().schedulerDraft.mode).toBe('single')

    // Click "恢复系统默认" -> restores policy & mode, keeps templateId and accountId
    const resetBtn = screen.getByRole('button', { name: /恢复系统默认/ })
    await user.click(resetBtn)

    expect(within(strip).getByText('已继承系统默认策略')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /恢复系统默认/ })).not.toBeInTheDocument()
    expect(screen.getByLabelText('最大等待时间 (分钟)')).toHaveValue(120)
    expect(screen.getByLabelText('申请成功后自动部署模板')).toHaveValue('tpl_comfyui')
    expect(useDraftStore.getState().policySource).toBe('system')
    expect(useDraftStore.getState().schedulerDraft.mode).toBe('priority')
    expect(useDraftStore.getState().schedulerDraft.templateId).toBe('tpl_comfyui')
  })

  it('live-syncs unedited drafts when Settings default policy changes, while leaving customized drafts untouched', async () => {
    const user = userEvent.setup()

    const { unmount } = renderAppRoutes(['/scheduler'])
    const strip = await screen.findByTestId('scheduler-policy-source-strip')
    const settingsLink = within(strip).getByRole('link', { name: /前往系统设置/ })
    await user.click(settingsLink)

    // Update Settings default policy: remove G4, add L4 -> H100 -> A100 -> L4
    const gpuGroup = await screen.findByRole('group', { name: '默认候选 GPU 列表' })
    await user.click(within(gpuGroup).getByRole('button', { name: 'G4' }))
    await user.click(within(gpuGroup).getByRole('button', { name: 'L4' }))
    await user.click(screen.getByRole('button', { name: /保存设置/ }))

    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/settings',
      )
      expect(putReqs).toHaveLength(1)
    })
    unmount()

    // Re-open /scheduler without local override -> reflects updated Settings policy (H100 -> A100 -> L4)
    const view2 = renderAppRoutes(['/scheduler'])
    expect(await screen.findByLabelText('L4 最低显存 (GB)')).toBeInTheDocument()
    expect(screen.queryByLabelText('G4 最低显存 (GB)')).not.toBeInTheDocument()

    // Now customize wait time to 30 minutes
    await user.click(screen.getByRole('button', { name: '30 分钟' }))
    expect(useDraftStore.getState().policySource).toBe('custom')
    view2.unmount()

    // Update Settings again to 240 min; customized draft must remain untouched at 30 min
    const settingsView = renderAppRoutes(['/settings'])
    const waitInput = await screen.findByLabelText('最大等待时间（分钟）')
    await user.clear(waitInput)
    await user.type(waitInput, '240')
    await user.click(screen.getByRole('button', { name: /保存设置/ }))
    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/settings',
      )
      expect(putReqs).toHaveLength(2)
    })
    settingsView.unmount()

    renderAppRoutes(['/scheduler'])
    expect(await screen.findByLabelText('最大等待时间 (分钟)')).toHaveValue(30)
    expect(screen.getByText('已自定义覆盖')).toBeInTheDocument()
  })

  it('falls back gracefully with a subtle warning when GET /api/v1/settings fails', async () => {
    vi.spyOn(api, 'getSettings').mockRejectedValue(
      new ApiError('Settings unavailable', 503, 'provider_unavailable', 'req_503', null),
    )

    renderAppRoutes(['/scheduler'])

    const strip = await screen.findByTestId('scheduler-policy-source-strip')
    expect(within(strip).getByText('已继承系统默认策略')).toBeInTheDocument()
    expect(
      await within(strip).findByText('系统默认策略加载失败，当前使用本地兜底配置'),
    ).toBeInTheDocument()
    // Form remains usable with local fallback policy
    expect(screen.getByLabelText('最大等待时间 (分钟)')).toHaveValue(120)
  })

  it('displays consistent hydrated chain in Daily Auto-Schedule override toggle and InheritedDefaultPolicyCard', async () => {
    const user = userEvent.setup()

    renderAppRoutes(['/scheduler?tab=daily'])

    const inheritedCard = await screen.findByTestId('inherited-default-policy-card')
    expect(within(inheritedCard).getByText('G4 → H100 → A100 (≥78 GB)')).toBeInTheDocument()

    // Override checkbox reflects hydrated G4 → H100 → A100 instead of stale L4 → A100 → H100
    const overrideCheckbox = screen.getByLabelText(
      /使用当前 GPU 顺位与策略覆盖默认设置 \(G4 → H100 → A100\)/,
    )
    expect(overrideCheckbox).toBeInTheDocument()

    await user.click(overrideCheckbox)
    await user.click(screen.getByRole('button', { name: /同步当前草稿/ }))
    expect(screen.getByText('G4 → H100 → A100')).toBeInTheDocument()
  })
})
