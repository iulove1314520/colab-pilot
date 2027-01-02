import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import {
  buildSchemaByKind,
  isTemplateDeployable,
  partitionTemplatesByDeployability,
  resolveBoundTemplateIssue,
} from '@/components/scheduler/templateSelectionUtils'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { TemplatesPage } from '@/pages/TemplatesPage'
import { DEFAULT_SCHEDULER_DRAFT, useDraftStore } from '@/stores/draftStore'
import type { AutoSchedule, Page, PluginSchema, Template } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeAutoSchedule(overrides: Partial<AutoSchedule> = {}): AutoSchedule {
  return {
    enabled: false,
    timezone: 'Asia/Shanghai',
    start_time: '02:00',
    end_time: '04:00',
    weekdays: [1, 2, 3, 4, 5],
    policy: null,
    template_id: null,
    active_now: false,
    current_window_start: null,
    current_window_end: null,
    next_window_start: null,
    next_window_end: null,
    last_window_key: null,
    last_triggered_at: null,
    last_task_id: null,
    last_checked_at: null,
    last_outcome: null,
    last_error: null,
    updated_at: '2026-01-01T18:01:00Z',
    ...overrides,
  }
}

function renderRoutes(initialEntries: string[]) {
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
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/deploy" element={<div>Deploy Route</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...view, queryClient }
}

describe('templateSelectionUtils pure helpers', () => {
  const schemas: PluginSchema[] = [
    {
      kind: 'clean',
      source: 'pilot',
      can_save: true,
      deployable: true,
      needs: [],
      parameters_schema: { type: 'object', properties: {} },
    },
    {
      kind: 'minimax_h3',
      source: 'pilot',
      can_save: true,
      deployable: false,
      needs: ['gpu'],
      parameters_schema: { type: 'object', properties: {} },
    },
  ]

  const templates: Template[] = [
    {
      id: 'tpl_clean',
      name: 'Clean Runtime',
      kind: 'clean',
      parameters: {},
      plugin: null,
      is_default: true,
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'tpl_draft',
      name: 'Minimax Draft',
      kind: 'minimax_h3',
      parameters: {},
      plugin: null,
      is_default: false,
      updated_at: '2026-01-01T00:00:00Z',
    },
  ]

  it('partitions deployable vs draft templates using schema.deployable', () => {
    const schemaByKind = buildSchemaByKind(schemas)
    expect(isTemplateDeployable(templates[0], schemaByKind)).toBe(true)
    expect(isTemplateDeployable(templates[1], schemaByKind)).toBe(false)

    const { deployableTemplates, draftTemplates } = partitionTemplatesByDeployability(
      templates,
      schemaByKind,
    )
    expect(deployableTemplates.map((t) => t.id)).toEqual(['tpl_clean'])
    expect(draftTemplates.map((t) => t.id)).toEqual(['tpl_draft'])
  })

  it('does not flag missing or draft template IDs until both queries are ready', () => {
    const schemaByKind = buildSchemaByKind(schemas)
    expect(
      resolveBoundTemplateIssue({
        templateId: 'tpl_deleted',
        templates,
        schemaByKind,
        ready: false,
      }),
    ).toBeNull()

    expect(
      resolveBoundTemplateIssue({
        templateId: 'tpl_deleted',
        templates,
        schemaByKind,
        ready: true,
      }),
    ).toEqual({
      reason: 'missing',
      templateId: 'tpl_deleted',
      templateName: null,
    })

    expect(
      resolveBoundTemplateIssue({
        templateId: 'tpl_draft',
        templates,
        schemaByKind,
        ready: true,
      }),
    ).toEqual({
      reason: 'non_deployable',
      templateId: 'tpl_draft',
      templateName: 'Minimax Draft',
    })

    expect(
      resolveBoundTemplateIssue({
        templateId: 'tpl_clean',
        templates,
        schemaByKind,
        ready: true,
      }),
    ).toBeNull()
  })
})

describe('Stale template reconciliation and draft filtering in Scheduler & Templates UI', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    localStorage.clear()
    fetchHandle = installApiFetchMock()
    useDraftStore.setState({
      schedulerDraft: {
        ...DEFAULT_SCHEDULER_DRAFT,
        policy: {
          ...DEFAULT_SCHEDULER_DRAFT.policy,
          priority: [...DEFAULT_SCHEDULER_DRAFT.policy.priority],
          retry: { ...DEFAULT_SCHEDULER_DRAFT.policy.retry },
        },
      },
      lastSubmittedScheduler: null,
      deploySelectedSessionId: '',
      deploySelectedTemplateId: '',
      deploySelectedKind: '',
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('filters non-deployable draft templates out of the immediate Scheduler auto-deploy dropdown', async () => {
    renderRoutes(['/scheduler'])

    const select = (await screen.findByLabelText('申请成功后自动部署模板')) as HTMLSelectElement
    await waitFor(() => {
      expect(screen.getByText(/已隐藏 1 个草稿模板/)).toBeInTheDocument()
    })

    const optionValues = Array.from(select.options).map((o) => o.value)
    expect(optionValues).toContain('')
    expect(optionValues).toContain('tpl_clean')
    expect(optionValues).toContain('tpl_comfyui')
    expect(optionValues).not.toContain('tpl_minimax_h3')
  })

  it('waits until both templates and plugin schemas finish loading before flagging a saved template ID', async () => {
    let resolveSchemas!: (value: Page<PluginSchema>) => void
    const pendingSchemas = new Promise<Page<PluginSchema>>((resolve) => {
      resolveSchemas = resolve
    })
    vi.spyOn(api, 'getPluginSchemas').mockReturnValueOnce(pendingSchemas)

    useDraftStore.setState({
      schedulerDraft: {
        ...DEFAULT_SCHEDULER_DRAFT,
        templateId: 'tpl_deleted_999',
      },
    })

    renderRoutes(['/scheduler'])
    expect(await screen.findByLabelText('申请成功后自动部署模板')).toBeInTheDocument()

    // While schemas are still loading, no stale-template warning should appear yet
    expect(screen.queryByTestId('stale-template-notice')).not.toBeInTheDocument()

    resolveSchemas({
      items: [
        {
          kind: 'clean',
          source: 'pilot',
          can_save: true,
          deployable: true,
          needs: [],
          parameters_schema: { type: 'object', properties: {} },
        },
      ],
      total: 1,
    })

    expect(await screen.findByTestId('stale-template-notice')).toBeInTheDocument()
    expect(screen.getByText(/原绑定的自动部署模板已被删除或不存在/)).toBeInTheDocument()
  })

  it('flags deleted schedulerDraft.templateId, blocks preflight/start, and resets in one click while preserving other fields', async () => {
    const user = userEvent.setup()
    useDraftStore.setState({
      schedulerDraft: {
        mode: 'single',
        accountId: 'acc_primary',
        templateId: 'tpl_removed_old',
        policy: {
          ...DEFAULT_SCHEDULER_DRAFT.policy,
          priority: [{ gpu: 'H100', min_vram_mib: 0 }],
          max_wait_seconds: 3600,
          max_cu_per_hour: 12.5,
        },
      },
    })

    renderRoutes(['/scheduler'])

    const notice = await screen.findByTestId('stale-template-notice')
    expect(notice).toHaveTextContent('原绑定的自动部署模板已被删除或不存在')

    const select = screen.getByLabelText('申请成功后自动部署模板') as HTMLSelectElement
    expect(select).toHaveAttribute('aria-invalid', 'true')
    expect(select.value).toBe('tpl_removed_old')

    const policyPanel = screen.getByTestId('scheduler-policy-panel')
    const preflightBtn = within(policyPanel).getByRole('button', { name: /预检调度/ })
    const startBtn = within(policyPanel).getByRole('button', { name: /开始自动调度申请 GPU/ })
    expect(preflightBtn).toBeDisabled()
    expect(startBtn).toBeDisabled()

    // One-click reset clears only templateId and preserves all other draft fields
    await user.click(within(notice).getByRole('button', { name: /重置为不自动部署/ }))

    await waitFor(() => {
      expect(screen.queryByTestId('stale-template-notice')).not.toBeInTheDocument()
    })

    const nextDraft = useDraftStore.getState().schedulerDraft
    expect(nextDraft.templateId).toBeNull()
    expect(nextDraft.mode).toBe('single')
    expect(nextDraft.accountId).toBe('acc_primary')
    expect(nextDraft.policy.priority).toEqual([{ gpu: 'H100', min_vram_mib: 0 }])
    expect(nextDraft.policy.max_wait_seconds).toBe(3600)
    expect(nextDraft.policy.max_cu_per_hour).toBe(12.5)

    expect(preflightBtn).toBeEnabled()
    expect(startBtn).toBeEnabled()

    await user.click(preflightBtn)
    await waitFor(() => {
      const preflightReqs = fetchHandle.requests.filter(
        (r) => r.method === 'POST' && r.path === '/scheduler/preflight',
      )
      expect(preflightReqs).toHaveLength(1)
      expect(preflightReqs[0].body).toMatchObject({ template_id: null })
    })
  })

  it('flags a persisted non-deployable draft templateId in immediate Scheduler and recovers in one click', async () => {
    const user = userEvent.setup()
    useDraftStore.setState({
      schedulerDraft: {
        ...DEFAULT_SCHEDULER_DRAFT,
        templateId: 'tpl_minimax_h3',
      },
    })

    renderRoutes(['/scheduler'])

    const notice = await screen.findByTestId('stale-template-notice')
    expect(notice).toHaveTextContent(/草稿状态，无法用于自动部署/)
    const policyPanel = screen.getByTestId('scheduler-policy-panel')
    expect(within(policyPanel).getByRole('button', { name: /预检调度/ })).toBeDisabled()
    expect(
      within(policyPanel).getByRole('button', { name: /开始自动调度申请 GPU/ }),
    ).toBeDisabled()

    await user.click(within(notice).getByRole('button', { name: /重置为不自动部署/ }))
    await waitFor(() => {
      expect(useDraftStore.getState().schedulerDraft.templateId).toBeNull()
      expect(within(policyPanel).getByRole('button', { name: /预检调度/ })).toBeEnabled()
    })
  })

  it('filters drafts in Daily Schedule, blocks enabling with a deleted template, and allows saving when disabled', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getAutoSchedule').mockResolvedValue(
      makeAutoSchedule({
        enabled: false,
        timezone: 'Asia/Shanghai',
        start_time: '02:00',
        end_time: '05:00',
        weekdays: [1, 3, 5],
        template_id: 'tpl_deleted_daily',
      }),
    )

    renderRoutes(['/scheduler?tab=daily'])

    const select = (await screen.findByLabelText('申请成功后自动部署模板')) as HTMLSelectElement
    const notice = await screen.findByTestId('stale-template-notice')
    expect(notice).toHaveTextContent('原绑定的自动部署模板已被删除或不存在')

    // Draft templates are excluded from selectable options
    const selectableOptionValues = Array.from(select.options)
      .filter((o) => !o.disabled)
      .map((o) => o.value)
    expect(selectableOptionValues).not.toContain('tpl_minimax_h3')
    expect(selectableOptionValues).toContain('tpl_clean')

    // While Daily Schedule is disabled, save button remains enabled and submits without forcing a template change
    const saveBtn = screen.getByRole('button', { name: /保存每日定时调度/ })
    expect(saveBtn).toBeEnabled()
    await user.click(saveBtn)

    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/scheduler/schedule',
      )
      expect(putReqs).toHaveLength(1)
      expect(putReqs[0].body).toMatchObject({
        enabled: false,
        template_id: 'tpl_deleted_daily',
      })
    })

    // Re-enabling the Daily Schedule blocks save until the stale template is resolved
    const enableSwitch = screen.getByRole('switch', { name: '启用每日自动定时调度' })
    await user.click(enableSwitch)

    expect(saveBtn).toBeDisabled()
    expect(screen.getByTestId('stale-template-notice')).toHaveTextContent(
      /请先重置为「不自动部署」或重新选择可用模板后再提交/,
    )

    // One-click reset clears template_id while preserving window/timezone/weekdays/enabled
    await user.click(
      within(screen.getByTestId('stale-template-notice')).getByRole('button', {
        name: /重置为不自动部署/,
      }),
    )

    await waitFor(() => {
      expect(screen.queryByTestId('stale-template-notice')).not.toBeInTheDocument()
      expect(saveBtn).toBeEnabled()
    })

    await user.click(saveBtn)
    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/scheduler/schedule',
      )
      expect(putReqs).toHaveLength(2)
      expect(putReqs[1].body).toMatchObject({
        enabled: true,
        timezone: 'Asia/Shanghai',
        start_time: '02:00',
        end_time: '05:00',
        weekdays: [1, 3, 5],
        template_id: null,
      })
    })
  })

  it('disables deploy on draft cards on TemplatesPage with hint while keeping other actions usable', async () => {
    const user = userEvent.setup()
    renderRoutes(['/templates'])

    const draftHeading = await screen.findByRole('heading', {
      name: /MiniMax H3 Video Studio/,
    })
    expect(draftHeading).toBeInTheDocument()

    // Wait for schemas to load so the draft badge and disabled deploy button appear
    expect(await screen.findByText('草稿')).toBeInTheDocument()
    expect(
      screen.getByText(/草稿模板暂不支持直接部署，您仍可编辑、复制、导出或删除此模板/),
    ).toBeInTheDocument()

    // Templates order: tpl_clean (0), tpl_comfyui (1), tpl_minimax_h3 (2)
    const deployButtons = screen.getAllByRole('button', { name: /去部署/ })
    expect(deployButtons[0]).toBeEnabled()
    expect(deployButtons[1]).toBeEnabled()
    expect(deployButtons[2]).toBeDisabled()

    // Other actions on the draft card remain enabled (edit inline + copy/export/delete in overflow menu)
    const draftCard = draftHeading.closest('div.rounded-lg') as HTMLElement | null
    expect(draftCard).not.toBeNull()
    if (draftCard) {
      expect(within(draftCard).getByRole('button', { name: /编辑/ })).toBeEnabled()
      await user.click(within(draftCard).getByRole('button', { name: '更多操作' }))
      expect(await screen.findByRole('button', { name: /复制/ })).toBeEnabled()
      expect(screen.getByRole('button', { name: /导出/ })).toBeEnabled()
      expect(screen.getByRole('button', { name: /删除/ })).toBeEnabled()
    }

    // schedulerDraft.templateId was not mutated
    expect(useDraftStore.getState().schedulerDraft.templateId).toBeNull()
  })

  it('clears matching schedulerDraft.templateId and deploySelectedTemplateId when deleting a template on TemplatesPage', async () => {
    const user = userEvent.setup()
    useDraftStore.setState({
      schedulerDraft: {
        ...DEFAULT_SCHEDULER_DRAFT,
        accountId: 'acc_primary',
        templateId: 'tpl_comfyui',
      },
      lastSubmittedScheduler: {
        ...DEFAULT_SCHEDULER_DRAFT,
        accountId: 'acc_primary',
        templateId: 'tpl_comfyui',
      },
      deploySelectedTemplateId: 'tpl_comfyui',
    })

    renderRoutes(['/templates'])

    expect(await screen.findByText('ComfyUI Flux Studio')).toBeInTheDocument()

    const comfyCard = screen
      .getByText('ComfyUI Flux Studio')
      .closest('div.rounded-lg') as HTMLElement | null
    expect(comfyCard).not.toBeNull()
    await user.click(within(comfyCard!).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('button', { name: /删除/ }))

    const confirmBtn = await screen.findByRole('button', { name: '确认删除' })
    await user.click(confirmBtn)

    await waitFor(() => {
      const state = useDraftStore.getState()
      expect(state.schedulerDraft.templateId).toBeNull()
      expect(state.schedulerDraft.accountId).toBe('acc_primary')
      expect(state.lastSubmittedScheduler?.templateId).toBeNull()
      expect(state.deploySelectedTemplateId).toBe('')
    })
  })

  it('preserves unrelated draft template IDs when deleting a different template', () => {
    useDraftStore.setState({
      schedulerDraft: {
        ...DEFAULT_SCHEDULER_DRAFT,
        templateId: 'tpl_clean',
      },
      deploySelectedTemplateId: 'tpl_clean',
    })

    useDraftStore.getState().clearDeletedTemplate('tpl_comfyui')

    const state = useDraftStore.getState()
    expect(state.schedulerDraft.templateId).toBe('tpl_clean')
    expect(state.deploySelectedTemplateId).toBe('tpl_clean')
  })
})
