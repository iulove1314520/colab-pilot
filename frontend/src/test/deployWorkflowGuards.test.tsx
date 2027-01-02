import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import * as React from 'react'
import { MemoryRouter } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import {
  FORM_VALIDATION_ERROR_MESSAGE,
  executeDeployFlow,
  type DeployFlowParams,
} from '@/components/deploy/deployFlow'
import { useDeployWorkflow } from '@/components/deploy/useDeployWorkflow'
import { useDraftStore } from '@/stores/draftStore'
import type { PluginSchema, Template } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeComfySchema(overrides: Partial<PluginSchema> = {}): PluginSchema {
  return {
    kind: 'comfyui',
    source: 'pilot',
    deployable: true,
    can_save: true,
    needs: [],
    parameters_schema: {
      type: 'object',
      properties: {
        port: {
          type: 'integer',
          title: 'port',
          default: 8188,
          minimum: 1024,
          maximum: 65535,
        },
      },
      required: ['port'],
    },
    ...overrides,
  }
}

function makeComfyTemplate(overrides: Partial<Template> = {}): Template {
  return {
    id: 'tpl_comfyui',
    name: 'ComfyUI Flux Studio',
    kind: 'comfyui',
    parameters: { port: 8188 },
    plugin: null,
    is_default: true,
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function makeDeployFlowParams(overrides: Partial<DeployFlowParams> = {}): DeployFlowParams {
  return {
    activeSchema: makeComfySchema(),
    selectedSessionId: 'sess_pilot_01',
    isSelectedSessionUnclaimed: false,
    selectedTemplate: makeComfyTemplate(),
    isDirty: false,
    draftName: '',
    formValues: { port: 8188 },
    setFormErrors: vi.fn(),
    onTemplateCreated: vi.fn(),
    onTemplateUpdated: vi.fn(),
    claimSession: vi.fn().mockResolvedValue(undefined),
    saveTemplate: vi.fn().mockResolvedValue(makeComfyTemplate()),
    createDeployment: vi.fn(),
    ...overrides,
  }
}

function renderDeployWorkflowHook() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/deploy']}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
  return renderHook(() => useDeployWorkflow(), { wrapper })
}

describe('executeDeployFlow guard order and validation', () => {
  it('validates schema parameters before checking can_save and aborts on invalid values', async () => {
    const params = makeDeployFlowParams({
      activeSchema: makeComfySchema({ can_save: false }),
      isDirty: true,
      formValues: { port: 99999 },
    })

    await expect(executeDeployFlow(params)).rejects.toThrow(FORM_VALIDATION_ERROR_MESSAGE)
    expect(params.setFormErrors).toHaveBeenCalledWith({
      port: 'port 不能大于 65535',
    })
    expect(params.claimSession).not.toHaveBeenCalled()
    expect(params.saveTemplate).not.toHaveBeenCalled()
    expect(params.createDeployment).not.toHaveBeenCalled()
  })

  it('rejects dirty saved template deploy when can_save is false after clearing form errors', async () => {
    const params = makeDeployFlowParams({
      activeSchema: makeComfySchema({ can_save: false }),
      isDirty: true,
      formValues: { port: 8288 },
    })

    await expect(executeDeployFlow(params)).rejects.toThrow('该应用类型当前不支持保存修改后的配置')
    expect(params.setFormErrors).toHaveBeenCalledWith({})
    expect(params.claimSession).not.toHaveBeenCalled()
    expect(params.saveTemplate).not.toHaveBeenCalled()
    expect(params.createDeployment).not.toHaveBeenCalled()
  })

  it('rejects custom config deploy when can_save is false after clearing form errors', async () => {
    const params = makeDeployFlowParams({
      activeSchema: makeComfySchema({ can_save: false }),
      selectedTemplate: null,
      isDirty: false,
      formValues: { port: 8288 },
    })

    await expect(executeDeployFlow(params)).rejects.toThrow('该应用类型当前不支持保存自定义配置')
    expect(params.setFormErrors).toHaveBeenCalledWith({})
    expect(params.claimSession).not.toHaveBeenCalled()
    expect(params.saveTemplate).not.toHaveBeenCalled()
    expect(params.createDeployment).not.toHaveBeenCalled()
  })

  it('allows clean saved template deploy when can_save is false without saving', async () => {
    const params = makeDeployFlowParams({
      activeSchema: makeComfySchema({ can_save: false }),
      isDirty: false,
      formValues: { port: 8188 },
    })

    await executeDeployFlow(params)
    expect(params.setFormErrors).toHaveBeenCalledWith({})
    expect(params.saveTemplate).not.toHaveBeenCalled()
    expect(params.createDeployment).toHaveBeenCalledWith({
      session_id: 'sess_pilot_01',
      template_id: 'tpl_comfyui',
    })
  })
})

describe('useDeployWorkflow can_save and schema validation guards', () => {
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

  it('blocks save-as-new with can_save toast before schema validation when can_save is false', async () => {
    vi.spyOn(api, 'getPluginSchemas').mockResolvedValue({
      items: [makeComfySchema({ can_save: false })],
      total: 1,
    })
    const createSpy = vi.spyOn(api, 'createTemplate')
    const toastErrorSpy = vi.spyOn(toast, 'error')

    const { result } = renderDeployWorkflowHook()
    await waitFor(() => {
      expect(result.current.templateDraft.activeSchema?.kind).toBe('comfyui')
      expect(result.current.templateDraft.selectedTemplate?.id).toBe('tpl_comfyui')
    })

    act(() => {
      result.current.templateDraft.handleFormValuesChange({ port: 99999 })
    })
    act(() => {
      result.current.templateDraft.saveTemplateMutation.mutate()
    })

    expect(toastErrorSpy).toHaveBeenCalledWith('该应用类型当前不支持保存模板')
    expect(result.current.templateDraft.formErrors).toEqual({})
    expect(createSpy).not.toHaveBeenCalled()
  })

  it('blocks save-as-new on schema validation failure and populates formErrors', async () => {
    const createSpy = vi.spyOn(api, 'createTemplate')
    const toastErrorSpy = vi.spyOn(toast, 'error')

    const { result } = renderDeployWorkflowHook()
    await waitFor(() => {
      expect(result.current.templateDraft.activeSchema?.kind).toBe('comfyui')
      expect(result.current.templateDraft.selectedTemplate?.id).toBe('tpl_comfyui')
    })

    act(() => {
      result.current.templateDraft.handleFormValuesChange({ port: 99999 })
    })
    act(() => {
      result.current.templateDraft.saveTemplateMutation.mutate()
    })

    expect(toastErrorSpy).toHaveBeenCalledWith(FORM_VALIDATION_ERROR_MESSAGE)
    expect(result.current.templateDraft.formErrors).toEqual({ port: 'port 不能大于 65535' })
    expect(createSpy).not.toHaveBeenCalled()
  })

  it('enforces selectedTemplate presence before can_save and validation in updateTemplateMutation', async () => {
    vi.spyOn(api, 'getPluginSchemas').mockResolvedValue({
      items: [makeComfySchema({ can_save: false })],
      total: 1,
    })
    const updateSpy = vi.spyOn(api, 'updateTemplate')
    const toastErrorSpy = vi.spyOn(toast, 'error')

    const { result } = renderDeployWorkflowHook()
    await waitFor(() => {
      expect(result.current.templateDraft.activeSchema?.kind).toBe('comfyui')
      expect(result.current.templateDraft.selectedTemplate?.id).toBe('tpl_comfyui')
    })

    act(() => {
      result.current.templateDraft.handleSelectTemplate('')
    })
    await waitFor(() => {
      expect(result.current.templateDraft.selectedTemplate).toBeNull()
    })

    act(() => {
      result.current.templateDraft.updateTemplateMutation.mutate()
    })

    expect(toastErrorSpy).toHaveBeenCalledWith('请先选择要更新的已保存模板')
    expect(updateSpy).not.toHaveBeenCalled()
  })

  it('blocks updateTemplateMutation with can_save toast before schema validation when can_save is false', async () => {
    vi.spyOn(api, 'getPluginSchemas').mockResolvedValue({
      items: [makeComfySchema({ can_save: false })],
      total: 1,
    })
    const updateSpy = vi.spyOn(api, 'updateTemplate')
    const toastErrorSpy = vi.spyOn(toast, 'error')

    const { result } = renderDeployWorkflowHook()
    await waitFor(() => {
      expect(result.current.templateDraft.activeSchema?.kind).toBe('comfyui')
      expect(result.current.templateDraft.selectedTemplate?.id).toBe('tpl_comfyui')
    })

    act(() => {
      result.current.templateDraft.handleFormValuesChange({ port: 99999 })
    })
    act(() => {
      result.current.templateDraft.updateTemplateMutation.mutate()
    })

    expect(toastErrorSpy).toHaveBeenCalledWith('该应用类型当前不支持保存模板')
    expect(result.current.templateDraft.formErrors).toEqual({})
    expect(updateSpy).not.toHaveBeenCalled()
  })

  it('blocks updateTemplateMutation on schema validation failure and populates formErrors', async () => {
    const updateSpy = vi.spyOn(api, 'updateTemplate')
    const toastErrorSpy = vi.spyOn(toast, 'error')

    const { result } = renderDeployWorkflowHook()
    await waitFor(() => {
      expect(result.current.templateDraft.activeSchema?.kind).toBe('comfyui')
      expect(result.current.templateDraft.selectedTemplate?.id).toBe('tpl_comfyui')
    })

    act(() => {
      result.current.templateDraft.handleFormValuesChange({ port: 99999 })
    })
    act(() => {
      result.current.templateDraft.updateTemplateMutation.mutate()
    })

    expect(toastErrorSpy).toHaveBeenCalledWith(FORM_VALIDATION_ERROR_MESSAGE)
    expect(result.current.templateDraft.formErrors).toEqual({ port: 'port 不能大于 65535' })
    expect(updateSpy).not.toHaveBeenCalled()
  })

  it('submits updateTemplateMutation with assembled payload when valid', async () => {
    const updateSpy = vi.spyOn(api, 'updateTemplate')

    const { result } = renderDeployWorkflowHook()
    await waitFor(() => {
      expect(result.current.templateDraft.activeSchema?.kind).toBe('comfyui')
      expect(result.current.templateDraft.selectedTemplate?.id).toBe('tpl_comfyui')
    })

    act(() => {
      result.current.templateDraft.handleFormValuesChange({ port: 8456 })
    })
    act(() => {
      result.current.templateDraft.updateTemplateMutation.mutate()
    })

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('tpl_comfyui', {
        name: 'ComfyUI Flux Studio',
        kind: 'comfyui',
        parameters: { port: 8456 },
        plugin: null,
      })
    })
  })

  it('emits validation toast before can_save toast on deployMutation and emits can_save toasts when valid', async () => {
    vi.spyOn(api, 'getPluginSchemas').mockResolvedValue({
      items: [makeComfySchema({ can_save: false })],
      total: 1,
    })
    const updateSpy = vi.spyOn(api, 'updateTemplate')
    const createSpy = vi.spyOn(api, 'createTemplate')
    const deploySpy = vi.spyOn(api, 'createDeployment')
    const toastErrorSpy = vi.spyOn(toast, 'error')

    const { result } = renderDeployWorkflowHook()
    await waitFor(() => {
      expect(result.current.templateDraft.activeSchema?.kind).toBe('comfyui')
      expect(result.current.templateDraft.selectedTemplate?.id).toBe('tpl_comfyui')
      expect(result.current.session.selectedSessionId).toBe('sess_pilot_01')
    })

    // 1. Invalid params + can_save: false -> validation error wins
    act(() => {
      result.current.templateDraft.handleFormValuesChange({ port: 99999 })
    })
    act(() => {
      result.current.execution.deployMutation.mutate('update')
    })
    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith(FORM_VALIDATION_ERROR_MESSAGE)
    })
    expect(result.current.templateDraft.formErrors).toEqual({ port: 'port 不能大于 65535' })

    // 2. Valid dirty params + can_save: false -> dirty can_save error
    toastErrorSpy.mockClear()
    act(() => {
      result.current.templateDraft.handleFormValuesChange({ port: 8288 })
    })
    act(() => {
      result.current.execution.deployMutation.mutate('update')
    })
    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('该应用类型当前不支持保存修改后的配置')
    })

    // 3. Custom mode + can_save: false -> custom can_save error
    toastErrorSpy.mockClear()
    act(() => {
      result.current.templateDraft.handleResetToSaved()
    })
    act(() => {
      result.current.templateDraft.handleSelectTemplate('')
    })
    await waitFor(() => {
      expect(result.current.templateDraft.selectedTemplate).toBeNull()
    })
    act(() => {
      result.current.execution.deployMutation.mutate()
    })
    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('该应用类型当前不支持保存自定义配置')
    })

    expect(updateSpy).not.toHaveBeenCalled()
    expect(createSpy).not.toHaveBeenCalled()
    expect(deploySpy).not.toHaveBeenCalled()
  })
})
