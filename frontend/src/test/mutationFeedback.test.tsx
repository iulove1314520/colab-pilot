import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { LogViewer } from '@/components/ui/LogViewer'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { TemplatesPage } from '@/pages/TemplatesPage'
import type { Log, Task, Template, TemplateInput } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function renderWithProviders(ui: React.ReactElement, initialEntries: string[] = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task_live_01',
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
    next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
    attempts: 1,
    current_gpu: 'L4',
    session_id: null,
    error: null,
    finished_at: null,
    ...overrides,
  }
}

function makeTemplate(overrides: Partial<Template> = {}): Template {
  return {
    id: 'tpl_a',
    name: '模板 A',
    kind: 'clean',
    parameters: {},
    plugin: null,
    is_default: false,
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function makeLog(): Log {
  return {
    id: 'log_1',
    resource_id: 'sess_01',
    at: '2026-01-01T00:00:00Z',
    level: 'info',
    gpu: 'L4',
    code: null,
    message: 'hello log',
  }
}

function getCardByTitle(title: string): HTMLElement {
  const titleEl = screen.getByText(title)
  const panel = titleEl.closest('section') ?? titleEl.closest('.rounded-lg')
  if (!panel) throw new Error(`Could not find card container for ${title}`)
  return panel as HTMLElement
}

describe('Scheduler mutation error feedback', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('shows toast.error when pauseTask fails', async () => {
    const user = userEvent.setup()
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id')
    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [makeTask({ status: 'waiting' })], total: 1 })
    vi.spyOn(api, 'pauseTask').mockRejectedValueOnce(new Error('Pause backend 500'))

    renderWithProviders(<SchedulerPage />, ['/scheduler'])

    const pauseBtn = await screen.findByRole('button', { name: '暂停' })
    await user.click(pauseBtn)

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Pause backend 500')
    })
  })

  it('shows toast.error when resumeTask fails', async () => {
    const user = userEvent.setup()
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id')
    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [makeTask({ status: 'paused' })], total: 1 })
    vi.spyOn(api, 'resumeTask').mockRejectedValueOnce(new Error('Resume backend 503'))

    renderWithProviders(<SchedulerPage />, ['/scheduler'])

    const resumeBtn = await screen.findByRole('button', { name: '恢复' })
    await user.click(resumeBtn)

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Resume backend 503')
    })
  })

  it('shows toast.error and keeps cancel ConfirmDialog open when cancelTask fails', async () => {
    const user = userEvent.setup()
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id')
    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [makeTask({ status: 'waiting' })], total: 1 })
    vi.spyOn(api, 'cancelTask').mockRejectedValueOnce(new Error('Cancel conflict 409'))

    renderWithProviders(<SchedulerPage />, ['/scheduler'])

    const cancelBtn = await screen.findByRole('button', { name: '取消' })
    await user.click(cancelBtn)

    const confirmBtn = await screen.findByRole('button', { name: '确认取消' })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Cancel conflict 409')
    })
    expect(screen.getByText('取消当前 GPU 调度任务')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认取消' })).toBeInTheDocument()
  })
})

describe('TemplatesPage mutation error toasts and per-template pending states', () => {
  let fetchHandle: ApiFetchMockHandle
  const twoTemplates: Template[] = [
    makeTemplate({ id: 'tpl_a', name: '模板 Alpha', is_default: false }),
    makeTemplate({ id: 'tpl_b', name: '模板 Beta', is_default: false }),
  ]

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    vi.spyOn(api, 'getTemplates').mockResolvedValue({ items: twoTemplates, total: twoTemplates.length })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('shows toast.error when copyTemplate, setDefaultTemplate, and deleteTemplate fail and keeps delete dialog open', async () => {
    const user = userEvent.setup()
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id')
    vi.spyOn(api, 'copyTemplate').mockRejectedValueOnce(new Error('Copy failed 500'))
    vi.spyOn(api, 'setDefaultTemplate').mockRejectedValueOnce(new Error('Default failed 500'))
    vi.spyOn(api, 'deleteTemplate').mockRejectedValueOnce(new Error('Delete failed 409'))

    renderWithProviders(<TemplatesPage />, ['/templates'])

    await screen.findByText('模板 Alpha')
    const cardA = getCardByTitle('模板 Alpha')

    await user.click(within(cardA).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('button', { name: '复制' }))
    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Copy failed 500')
    })

    await user.click(await screen.findByRole('button', { name: '设为默认' }))
    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Default failed 500')
    })

    await user.click(await screen.findByRole('button', { name: '删除' }))
    const confirmDeleteBtn = await screen.findByRole('button', { name: '确认删除' })
    await user.click(confirmDeleteBtn)

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Delete failed 409')
    })
    expect(screen.getByText('删除模板「模板 Alpha」')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认删除' })).toBeInTheDocument()
  })

  it('disables only the active card set-default button while setDefaultTemplate is pending', async () => {
    const user = userEvent.setup()
    const deferred = createDeferred<Template>()
    vi.spyOn(api, 'setDefaultTemplate').mockReturnValueOnce(deferred.promise)

    renderWithProviders(<TemplatesPage />, ['/templates'])

    await screen.findByText('模板 Alpha')
    const cardA = getCardByTitle('模板 Alpha')
    const cardB = getCardByTitle('模板 Beta')

    await user.click(within(cardA).getByRole('button', { name: '更多操作' }))
    const defaultBtnA = await screen.findByRole('button', { name: '设为默认' })
    await user.click(defaultBtnA)

    await waitFor(() => {
      expect(defaultBtnA).toBeDisabled()
    })

    await user.keyboard('{Escape}')
    await user.click(within(cardB).getByRole('button', { name: '更多操作' }))
    const defaultBtnB = await screen.findByRole('button', { name: '设为默认' })
    expect(defaultBtnB).not.toBeDisabled()

    await user.keyboard('{Escape}')
    deferred.resolve(makeTemplate({ id: 'tpl_a', name: '模板 Alpha', is_default: true }))

    await user.click(within(cardA).getByRole('button', { name: '更多操作' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '设为默认' })).not.toBeDisabled()
    })
  })

  it('disables only the active card copy button while copyTemplate is pending', async () => {
    const user = userEvent.setup()
    const deferred = createDeferred<Template>()
    vi.spyOn(api, 'copyTemplate').mockReturnValueOnce(deferred.promise)

    renderWithProviders(<TemplatesPage />, ['/templates'])

    await screen.findByText('模板 Alpha')
    const cardA = getCardByTitle('模板 Alpha')
    const cardB = getCardByTitle('模板 Beta')

    await user.click(within(cardA).getByRole('button', { name: '更多操作' }))
    const copyBtnA = await screen.findByRole('button', { name: '复制' })
    await user.click(copyBtnA)

    await waitFor(() => {
      expect(copyBtnA).toBeDisabled()
    })

    await user.keyboard('{Escape}')
    await user.click(within(cardB).getByRole('button', { name: '更多操作' }))
    const copyBtnB = await screen.findByRole('button', { name: '复制' })
    expect(copyBtnB).not.toBeDisabled()

    await user.keyboard('{Escape}')
    deferred.resolve(makeTemplate({ id: 'tpl_a_copy', name: '模板 Alpha (副本)' }))

    await user.click(within(cardA).getByRole('button', { name: '更多操作' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '复制' })).not.toBeDisabled()
    })
  })

  it('disables only the active card export button while exporting and clears state with error toast on failure', async () => {
    const user = userEvent.setup()
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id')
    const deferred = createDeferred<TemplateInput>()
    vi.spyOn(api, 'exportTemplate').mockReturnValueOnce(deferred.promise)

    renderWithProviders(<TemplatesPage />, ['/templates'])

    await screen.findByText('模板 Alpha')
    const cardA = getCardByTitle('模板 Alpha')
    const cardB = getCardByTitle('模板 Beta')

    await user.click(within(cardA).getByRole('button', { name: '更多操作' }))
    const exportBtnA = await screen.findByRole('button', { name: '导出' })
    await user.click(exportBtnA)

    await waitFor(() => {
      expect(exportBtnA).toBeDisabled()
    })

    await user.keyboard('{Escape}')
    await user.click(within(cardB).getByRole('button', { name: '更多操作' }))
    const exportBtnB = await screen.findByRole('button', { name: '导出' })
    expect(exportBtnB).not.toBeDisabled()

    await user.keyboard('{Escape}')
    deferred.reject(new Error('Export backend 502'))

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Export backend 502')
    })
    await user.click(within(cardA).getByRole('button', { name: '更多操作' }))
    expect(await screen.findByRole('button', { name: '导出' })).not.toBeDisabled()
  })

  it('preserves existing plugin metadata on edit and sends plugin: null for newly created templates', async () => {
    const user = userEvent.setup()
    const pluginSpec = {
      source: 'https://github.com/example/custom-plugin',
      revision: 'v1.2.3',
      permissions: ['network'],
      needs: ['hf_token'],
      trusted: false as const,
    }
    const templatesWithPlugin: Template[] = [
      makeTemplate({
        id: 'tpl_plugin',
        name: '插件模板',
        kind: 'clean',
        plugin: pluginSpec,
      }),
    ]
    vi.spyOn(api, 'getTemplates').mockResolvedValue({
      items: templatesWithPlugin,
      total: templatesWithPlugin.length,
    })
    const updateSpy = vi
      .spyOn(api, 'updateTemplate')
      .mockResolvedValueOnce(templatesWithPlugin[0])
    const createSpy = vi
      .spyOn(api, 'createTemplate')
      .mockResolvedValueOnce(makeTemplate({ id: 'tpl_new', name: '全新模板', plugin: null }))

    renderWithProviders(<TemplatesPage />, ['/templates'])

    await screen.findByText('插件模板')
    const card = getCardByTitle('插件模板')
    await user.click(within(card).getByRole('button', { name: '编辑' }))

    const editDialog = await screen.findByRole('dialog')
    await user.click(within(editDialog).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        'tpl_plugin',
        expect.objectContaining({
          name: '插件模板',
          kind: 'clean',
          plugin: pluginSpec,
        }),
      )
    })

    // Creating a brand-new template still submits plugin: null
    await user.click(screen.getByRole('button', { name: '新建模板' }))
    const createDialog = await screen.findByRole('dialog')
    await user.type(within(createDialog).getByLabelText('模板名称'), '全新模板')
    await user.click(within(createDialog).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: '全新模板',
          kind: 'clean',
          plugin: null,
        }),
      )
    })
  })

  it('disables the JSON import button while importTemplate is pending and ignores concurrent uploads', async () => {
    const deferred = createDeferred<Template>()
    const importSpy = vi.spyOn(api, 'importTemplate').mockReturnValueOnce(deferred.promise)

    const { container } = renderWithProviders(<TemplatesPage />, ['/templates'])
    await screen.findByText('模板 Alpha')

    const importBtn = screen.getByRole('button', { name: '导入 JSON' })
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput).not.toBeNull()

    const validJson = JSON.stringify({ name: '导入模板', kind: 'clean', parameters: {} })
    const firstFile = new File([validJson], 'template.json', { type: 'application/json' })
    Object.defineProperty(firstFile, 'text', { value: async () => validJson })

    fireEvent.change(fileInput, { target: { files: [firstFile] } })

    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledTimes(1)
      expect(importBtn).toBeDisabled()
      expect(fileInput).toBeDisabled()
    })

    // Second change while pending must be ignored
    const secondFile = new File([validJson], 'template-2.json', { type: 'application/json' })
    Object.defineProperty(secondFile, 'text', { value: async () => validJson })
    fireEvent.change(fileInput, { target: { files: [secondFile] } })
    expect(importSpy).toHaveBeenCalledTimes(1)

    deferred.resolve(makeTemplate({ id: 'tpl_imported', name: '导入模板' }))

    await waitFor(() => {
      expect(importBtn).not.toBeDisabled()
      expect(fileInput).not.toBeDisabled()
    })
  })
})

describe('LogViewer clipboard failure toast', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows toast.error when navigator.clipboard.writeText rejects', async () => {
    const user = userEvent.setup()
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id')
    const writeTextMock = vi.fn().mockRejectedValueOnce(new Error('Clipboard permission denied'))

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    })

    render(<LogViewer logs={[makeLog()]} title="任务日志" />)

    await user.click(screen.getByRole('button', { name: '复制' }))

    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1)
      expect(toastErrorSpy).toHaveBeenCalledWith('复制失败，请检查浏览器剪贴板权限或手动复制')
    })
  })
})
