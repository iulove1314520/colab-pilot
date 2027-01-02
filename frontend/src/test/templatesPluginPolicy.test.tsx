import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { api } from '@/api/endpoints'
import {
  TemplateEditorDialog,
  type TemplateEditorState,
} from '@/components/templates/TemplateEditorDialog'
import { ERROR_CODE_LABELS, KIND_LABELS } from '@/lib/domainLabels'
import { TemplatesPage } from '@/pages/TemplatesPage'
import { useDraftStore } from '@/stores/draftStore'
import type { PluginSchema, Template } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

const BUILTIN_SCHEMAS: PluginSchema[] = [
  {
    kind: 'clean',
    source: 'pilot',
    can_save: true,
    deployable: true,
    needs: [],
    parameters_schema: { type: 'object', properties: {} },
  },
  {
    kind: 'comfyui',
    source: 'pilot',
    can_save: true,
    deployable: true,
    needs: [],
    parameters_schema: {
      type: 'object',
      properties: {
        precision: { type: 'string', title: '精度', enum: ['auto', 'fp16'], default: 'auto' },
      },
    },
  },
  {
    kind: 'minimax_h3',
    source: 'pilot',
    can_save: true,
    deployable: false,
    needs: ['hf_token'],
    parameters_schema: {
      type: 'object',
      properties: {
        preset: { type: 'string', title: '预设', default: 'minimax-h3-studio' },
      },
    },
  },
  {
    kind: 'llama_cpp',
    source: 'pilot',
    can_save: true,
    deployable: true,
    needs: [],
    parameters_schema: {
      type: 'object',
      properties: {
        model_file: { type: 'string', title: '模型文件', default: 'llama-3.gguf' },
      },
    },
  },
  {
    kind: 'jupyter',
    source: 'pilot',
    can_save: true,
    deployable: true,
    needs: [],
    parameters_schema: {
      type: 'object',
      properties: {
        interface: { type: 'string', title: '界面', enum: ['lab', 'notebook'], default: 'lab' },
      },
    },
  },
]

const LEGACY_PLUGIN_SPEC = {
  source: 'https://github.com/org/custom-worker',
  revision: 'main',
  permissions: [],
  needs: [],
  trusted: false as const,
}

const LEGACY_PLUGIN_TEMPLATE: Template = {
  id: 'tpl_legacy_plugin',
  name: 'Legacy External Plugin',
  kind: 'plugin',
  parameters: { custom_flag: 'enabled' },
  plugin: LEGACY_PLUGIN_SPEC,
  is_default: false,
  updated_at: '2026-01-01T00:00:00Z',
}

function renderTemplatesPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/templates']}>
        <Routes>
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/deploy" element={<div>Deploy Route</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('TemplatesPage backend-driven kinds and untrusted plugin policy', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    localStorage.clear()
    fetchHandle = installApiFetchMock()
    vi.spyOn(api, 'getPluginSchemas').mockResolvedValue({
      items: BUILTIN_SCHEMAS,
      total: BUILTIN_SCHEMAS.length,
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('omits plugin from the template editor kind selector when backend only returns built-in schemas', async () => {
    const user = userEvent.setup()
    renderTemplatesPage()

    expect(await screen.findByText('ComfyUI Flux Studio')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /新建模板/ }))

    const kindSelect = await screen.findByLabelText('应用类型')
    const optionValues = Array.from(kindSelect.querySelectorAll('option')).map((opt) => opt.value)
    expect(optionValues).toEqual(['clean', 'comfyui', 'minimax_h3', 'llama_cpp', 'jupyter'])
    expect(optionValues).not.toContain('plugin')
    expect(within(kindSelect).queryByText(KIND_LABELS.plugin)).not.toBeInTheDocument()
  })

  it('marks legacy plugin template as non-deployable, warns in editor, and resets plugin and rawJson on kind switch', async () => {
    const user = userEvent.setup()
    fetchHandle.restore()
    fetchHandle = installApiFetchMock({ extraTemplates: [LEGACY_PLUGIN_TEMPLATE] })
    const saveSpy = vi.spyOn(api, 'updateTemplate').mockResolvedValue({
      ...LEGACY_PLUGIN_TEMPLATE,
      kind: 'comfyui',
      parameters: { precision: 'auto' },
      plugin: null,
    })

    renderTemplatesPage()

    const legacyHeading = await screen.findByRole('heading', { name: /Legacy External Plugin/ })
    const legacyCard = legacyHeading.closest('div.rounded-lg') as HTMLElement
    expect(legacyCard).not.toBeNull()

    await waitFor(() => {
      expect(within(legacyCard).getByText('草稿')).toBeInTheDocument()
      expect(within(legacyCard).getByRole('button', { name: /去部署/ })).toBeDisabled()
    })

    await user.click(within(legacyCard).getByRole('button', { name: /编辑/ }))

    expect(
      await screen.findByText(/服务端策略已禁止保存未受信任插件。请先切换为受支持的应用类型后再保存/),
    ).toBeInTheDocument()
    const saveBtn = screen.getByRole('button', { name: '保存' })
    expect(saveBtn).toBeDisabled()

    const kindSelect = screen.getByLabelText('应用类型')
    await user.selectOptions(kindSelect, 'comfyui')

    expect(saveBtn).toBeEnabled()
    expect(
      screen.queryByText(/服务端策略已禁止保存未受信任插件/),
    ).not.toBeInTheDocument()

    await user.click(saveBtn)
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        'tpl_legacy_plugin',
        expect.objectContaining({
          name: 'Legacy External Plugin',
          kind: 'comfyui',
          parameters: { precision: 'auto' },
          plugin: null,
        }),
      )
    })
  })

  it('avoids false draft badges while schemas load and blocks deploy until deployability is confirmed', async () => {
    const user = userEvent.setup()
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '')
    const pendingSchemas = new Promise<never>(() => {})
    vi.spyOn(api, 'getPluginSchemas').mockReturnValueOnce(pendingSchemas)

    renderTemplatesPage()

    const comfyTitle = await screen.findByText('ComfyUI Flux Studio')
    const comfyCard = comfyTitle.closest('div.rounded-lg') as HTMLElement
    expect(within(comfyCard).queryByText('草稿')).not.toBeInTheDocument()

    const deployBtn = within(comfyCard).getByRole('button', { name: /去部署/ })
    expect(deployBtn).toBeEnabled()
    await user.click(deployBtn)

    expect(warnSpy).toHaveBeenCalledWith('应用规范加载中，请稍后再试')
    expect(screen.queryByText('Deploy Route')).not.toBeInTheDocument()
    expect(useDraftStore.getState().schedulerDraft.templateId).toBeNull()

    await user.click(screen.getByRole('button', { name: /新建模板/ }))
    expect(await screen.findByLabelText('应用类型')).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
  })

  it('surfaces updated server-policy error copy when importing an untrusted plugin JSON template', async () => {
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
    vi.spyOn(api, 'importTemplate').mockRejectedValueOnce(
      new ApiError(ERROR_CODE_LABELS.plugin_untrusted, 403, 'plugin_untrusted'),
    )

    const { container } = renderTemplatesPage()
    expect(await screen.findByText('ComfyUI Flux Studio')).toBeInTheDocument()

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput).not.toBeNull()
    const payload = JSON.stringify({
      name: 'Untrusted Plugin Import',
      kind: 'plugin',
      parameters: {},
      plugin: { source: 'github', ref: 'evil/worker' },
    })
    const file = new File([payload], 'plugin.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(payload) })
    fireEvent.change(fileInput, { target: { files: [file] } })

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith(ERROR_CODE_LABELS.plugin_untrusted)
    })
    expect(ERROR_CODE_LABELS.plugin_untrusted).not.toContain('仅支持保存草稿')
  })

  it('resets both plugin and rawJson to clean defaults when switching kind in TemplateEditorDialog', async () => {
    const user = userEvent.setup()
    const onEditorChange = vi.fn()
    const editor: TemplateEditorState = {
      id: 'tpl_legacy_plugin',
      name: 'Legacy External Plugin',
      kind: 'plugin',
      params: { custom_flag: 'enabled' },
      rawJson: '{"custom_flag":"enabled"}',
      plugin: LEGACY_PLUGIN_SPEC,
    }
    const schemaByKind = new Map(BUILTIN_SCHEMAS.map((s) => [s.kind, s]))

    render(
      <TemplateEditorDialog
        open
        editor={editor}
        formErrors={{}}
        schemaByKind={schemaByKind}
        isSaving={false}
        onOpenChange={() => {}}
        onEditorChange={onEditorChange}
        onFormErrorsChange={() => {}}
        onSave={() => {}}
      />,
    )

    await user.selectOptions(screen.getByLabelText('应用类型'), 'comfyui')
    expect(onEditorChange).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'comfyui',
        params: { precision: 'auto' },
        rawJson: '{}',
        plugin: null,
      }),
    )
  })
})
