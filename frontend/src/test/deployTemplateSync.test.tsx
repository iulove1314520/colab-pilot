import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { AppRoutes } from '@/App'
import { useDraftStore } from '@/stores/draftStore'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function renderAppAt(route: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Deploy template state sync and inline edits', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    localStorage.clear()
    useDraftStore.setState({
      deploySelectedSessionId: '',
      deploySelectedTemplateId: '',
      deploySelectedKind: '',
    })
    fetchHandle = installApiFetchMock({
      extraTemplates: [
        {
          id: 'tpl_comfyui_alt',
          name: 'ComfyUI Custom Port 9001',
          kind: 'comfyui',
          parameters: { port: 9001 },
          plugin: null,
          is_default: false,
          updated_at: new Date().toISOString(),
        },
      ],
    })
  })

  afterEach(() => {
    fetchHandle.restore()
  })

  it('hands off a non-clean template from /templates to /deploy with matching kind, template, and SchemaForm values', async () => {
    const user = userEvent.setup()
    renderAppAt('/templates')

    expect(await screen.findByText('ComfyUI Custom Port 9001')).toBeInTheDocument()

    const useButtons = screen.getAllByRole('button', { name: /去部署/ })
    // Templates order: tpl_clean (0), tpl_comfyui (1), tpl_minimax_h3 (2), tpl_comfyui_alt (3)
    await user.click(useButtons[3])

    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    expect(useDraftStore.getState().deploySelectedKind).toBe('comfyui')
    expect(useDraftStore.getState().deploySelectedTemplateId).toBe('tpl_comfyui_alt')

    const tplSelect = screen.getByLabelText('配置来源 / 已保存模板') as HTMLSelectElement
    expect(tplSelect.value).toBe('tpl_comfyui_alt')

    const portInput = screen.getByLabelText('port') as HTMLInputElement
    expect(portInput.value).toBe('9001')
  })

  it('syncs selectedKind from the loaded template record when savedTemplateId is set without deploySelectedKind', async () => {
    useDraftStore.setState({
      deploySelectedTemplateId: 'tpl_comfyui_alt',
      deploySelectedKind: '',
    })

    renderAppAt('/deploy')

    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    const tplSelect = screen.getByLabelText('配置来源 / 已保存模板') as HTMLSelectElement
    expect(tplSelect.value).toBe('tpl_comfyui_alt')
    const portInput = screen.getByLabelText('port') as HTMLInputElement
    expect(portInput.value).toBe('9001')
  })

  it('populates SchemaForm values when switching saved templates in the dropdown', async () => {
    const user = userEvent.setup()
    useDraftStore.setState({
      deploySelectedKind: 'comfyui',
      deploySelectedTemplateId: 'tpl_comfyui',
    })

    renderAppAt('/deploy')
    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()

    const portInput = screen.getByLabelText('port') as HTMLInputElement
    expect(portInput.value).toBe('8188')

    const tplSelect = screen.getByLabelText('配置来源 / 已保存模板')
    await user.selectOptions(tplSelect, 'tpl_comfyui_alt')

    await waitFor(() => {
      expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('9001')
    })
  })

  it('tracks dirty state, marks plan preview stale, and resets back to saved template values', async () => {
    const user = userEvent.setup()
    useDraftStore.setState({
      deploySelectedKind: 'comfyui',
      deploySelectedTemplateId: 'tpl_comfyui',
    })

    renderAppAt('/deploy')
    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    expect(await screen.findByText('127.0.0.1:8188')).toBeInTheDocument()
    expect(screen.queryByText(/预览基于上次已保存版本/)).not.toBeInTheDocument()

    const portInput = screen.getByLabelText('port')
    fireEvent.change(portInput, { target: { value: '8288' } })

    expect(
      await screen.findByText(/已基于「ComfyUI Flux Studio」修改参数（未保存）/),
    ).toBeInTheDocument()
    expect(screen.getByText('预览基于上次已保存版本')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '仅保存副本' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '更新当前模板并部署' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '另存为新模板并部署' })).toBeEnabled()

    // Reset to saved template values
    await user.click(screen.getByRole('button', { name: /恢复模板默认值/ }))

    await waitFor(() => {
      expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('8188')
      expect(
        screen.queryByText(/已基于「ComfyUI Flux Studio」修改参数（未保存）/),
      ).not.toBeInTheDocument()
      expect(screen.queryByText('预览基于上次已保存版本')).not.toBeInTheDocument()
    })
  })

  it('supports overwriting the selected template via api.updateTemplate and saving as new via api.createTemplate', async () => {
    const user = userEvent.setup()
    const updateSpy = vi.spyOn(api, 'updateTemplate')
    const createSpy = vi.spyOn(api, 'createTemplate')

    useDraftStore.setState({
      deploySelectedKind: 'comfyui',
      deploySelectedTemplateId: 'tpl_comfyui',
    })

    renderAppAt('/deploy')
    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()

    // Edit and overwrite existing template via explicit update-and-deploy action
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '8299' } })
    await user.click(screen.getByRole('button', { name: '更新当前模板并部署' }))

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        'tpl_comfyui',
        expect.objectContaining({
          name: 'ComfyUI Flux Studio',
          kind: 'comfyui',
          parameters: { port: 8299 },
        }),
      )
      expect(
        screen.queryByText(/已基于「ComfyUI Flux Studio」修改参数（未保存）/),
      ).not.toBeInTheDocument()
    })

    // Edit again and save as a new template copy without deploying
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '8300' } })
    const nameInput = await screen.findByLabelText(/新模板名称/)
    await user.type(nameInput, 'ComfyUI Port 8300')
    await user.click(screen.getByRole('button', { name: '仅保存副本' }))

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'ComfyUI Port 8300',
          kind: 'comfyui',
          parameters: { port: 8300 },
        }),
      )
      expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('8300')
    })

    updateSpy.mockRestore()
    createSpy.mockRestore()
  })

  it('validates SchemaForm and updates the template before deploying when unsaved edits exist', async () => {
    const user = userEvent.setup()
    const updateSpy = vi.spyOn(api, 'updateTemplate')
    const deploySpy = vi.spyOn(api, 'createDeployment')

    useDraftStore.setState({
      deploySelectedKind: 'comfyui',
      deploySelectedTemplateId: 'tpl_comfyui',
    })

    renderAppAt('/deploy')
    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()

    // Out-of-range port (> 65535) preserves draft and shows inline validation error on blur
    const portInput = screen.getByLabelText('port')
    await user.clear(portInput)
    await user.type(portInput, '99999')
    await user.tab()
    expect(portInput).toHaveValue(99999)
    expect(portInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('须不大于 65535')).toBeInTheDocument()
    expect(updateSpy).not.toHaveBeenCalled()
    expect(deploySpy).not.toHaveBeenCalled()

    // Valid port updates the template first, then calls createDeployment
    fireEvent.change(portInput, { target: { value: '8444' } })
    await user.click(screen.getByRole('button', { name: '更新当前模板并部署' }))

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        'tpl_comfyui',
        expect.objectContaining({
          kind: 'comfyui',
          parameters: { port: 8444 },
        }),
      )
      expect(deploySpy).toHaveBeenCalledWith({
        session_id: 'sess_pilot_01',
        template_id: 'tpl_comfyui',
      })
    })

    updateSpy.mockRestore()
    deploySpy.mockRestore()
  })

  it('supports explicit custom config option: clears selectedTemplateId, loads schema defaults, and deploys newly created template', async () => {
    const user = userEvent.setup()
    const createTplSpy = vi.spyOn(api, 'createTemplate')
    const deploySpy = vi.spyOn(api, 'createDeployment')

    useDraftStore.setState({
      deploySelectedKind: 'comfyui',
      deploySelectedTemplateId: 'tpl_comfyui_alt',
    })

    renderAppAt('/deploy')
    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('9001')

    // Select "新建自定义配置" (empty value)
    const tplSelect = screen.getByLabelText('配置来源 / 已保存模板') as HTMLSelectElement
    await user.selectOptions(tplSelect, '')

    await waitFor(() => {
      expect(tplSelect.value).toBe('')
      expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('8188')
    })

    const nameInput = screen.getByLabelText(/新模板名称/)
    await user.type(nameInput, 'My Custom ComfyUI')
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '8555' } })

    await user.click(screen.getByRole('button', { name: /保存并开始模拟部署/ }))

    await waitFor(() => {
      expect(createTplSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'My Custom ComfyUI',
          kind: 'comfyui',
          parameters: { port: 8555 },
        }),
      )
      expect(deploySpy).toHaveBeenCalledWith({
        session_id: 'sess_pilot_01',
        template_id: expect.stringMatching(/^tpl_created_/),
      })
    })

    createTplSpy.mockRestore()
    deploySpy.mockRestore()
  })
})
