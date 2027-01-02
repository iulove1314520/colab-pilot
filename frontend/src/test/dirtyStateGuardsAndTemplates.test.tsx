import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { createAppRouteObjects } from '@/appRoutes'
import { useDraftStore } from '@/stores/draftStore'
import type { AutoSchedule } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function renderWithDataRouter(initialRoute: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  const router = createMemoryRouter(createAppRouteObjects({ withAuthGate: false }), {
    initialEntries: [initialRoute],
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...view, router }
}

function dispatchBeforeUnload(): BeforeUnloadEvent {
  const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent
  window.dispatchEvent(event)
  return event
}

function makeAutoSchedule(overrides: Partial<AutoSchedule> = {}): AutoSchedule {
  return {
    enabled: true,
    timezone: 'Asia/Shanghai',
    start_time: '09:00',
    end_time: '12:00',
    weekdays: [1, 2, 3, 4, 5],
    policy: null,
    template_id: 'tpl_comfyui',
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
    updated_at: null,
    ...overrides,
  }
}

describe('Dirty-state guards and safe template lifecycle', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    localStorage.clear()
    useDraftStore.setState({
      deploySelectedSessionId: '',
      deploySelectedTemplateId: 'tpl_comfyui',
      deploySelectedKind: 'comfyui',
    })
    fetchHandle = installApiFetchMock({
      extraTemplates: [
        {
          id: 'tpl_comfyui_alt',
          name: 'ComfyUI Alt 9001',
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
    vi.restoreAllMocks()
  })

  it('guards SettingsPage with beforeunload and route-leave confirmation only when dirty', async () => {
    const user = userEvent.setup()
    const { router } = renderWithDataRouter('/settings')

    expect(await screen.findByRole('heading', { name: '系统设置' })).toBeInTheDocument()

    // Clean state: beforeunload is not blocked
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    // Edit policy field -> dirty (max_session_cu can be raised even while a session is active)
    const maxCuInput = await screen.findByLabelText(/单次消费上限/)
    await user.clear(maxCuInput)
    await user.type(maxCuInput, '50')

    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    // Attempt to navigate away via data router
    await act(async () => {
      await router.navigate('/deploy')
    })
    expect(await screen.findByText('放弃未保存的设置更改？')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')

    // Cancel keeps user on /settings with edits preserved
    await user.click(screen.getByRole('button', { name: '继续编辑' }))
    expect(screen.queryByText('放弃未保存的设置更改？')).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')
    expect(maxCuInput).toHaveValue(50)

    // Try navigating again and confirm discard
    await act(async () => {
      await router.navigate('/deploy')
    })
    await user.click(await screen.findByRole('button', { name: '放弃修改' }))

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/deploy')
    })
  })

  it('guards SchedulerPage tab switch and route leave when DailyAutoScheduleView is dirty', async () => {
    const user = userEvent.setup()
    const { router } = renderWithDataRouter('/scheduler')

    const dailyTab = await screen.findByRole('tab', { name: /每日自动定时/ })
    await user.click(dailyTab)
    const timeInput = await screen.findByLabelText('开始时间')

    // Clean state: beforeunload is not blocked
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    // Make daily schedule dirty by changing trigger time
    fireEvent.change(timeInput, { target: { value: '10:30' } })
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    // Switching back to 立即申请任务 prompts confirmation
    await user.click(screen.getByRole('tab', { name: /立即申请任务/ }))
    expect(await screen.findByText('放弃未保存的每日定时配置？')).toBeInTheDocument()

    // Cancel stays on daily tab with edited value
    await user.click(screen.getByRole('button', { name: '继续编辑' }))
    expect((screen.getByLabelText('开始时间') as HTMLInputElement).value).toBe('10:30')

    // Leaving route via data router also prompts
    await act(async () => {
      await router.navigate('/templates')
    })
    expect(await screen.findByText('放弃未保存的每日定时配置？')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '继续编辑' }))
    expect(router.state.location.pathname).toBe('/scheduler')

    // Confirming tab switch discards edits and switches tab
    await user.click(screen.getByRole('tab', { name: /立即申请任务/ }))
    await user.click(await screen.findByRole('button', { name: '放弃修改' }))
    expect(await screen.findByTestId('immediate-task-workspace')).toBeInTheDocument()
  })

  it('prompts before switching template, app kind, or route in DeployPage when parameters are dirty', async () => {
    const user = userEvent.setup()
    const { router } = renderWithDataRouter('/deploy')

    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false)

    // Edit port to make deploy form dirty
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '8288' } })
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true)

    // Attempt to switch saved template -> prompt, then cancel
    const tplSelect = screen.getByLabelText('配置来源 / 已保存模板') as HTMLSelectElement
    await user.selectOptions(tplSelect, 'tpl_comfyui_alt')
    expect(await screen.findByText('放弃未保存的部署参数？')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '继续编辑' }))
    expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('8288')

    // Attempt to switch app kind -> prompt, then cancel
    await user.click(screen.getByRole('button', { name: /纯净/ }))
    expect(await screen.findByText('放弃未保存的部署参数？')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '继续编辑' }))
    expect(screen.getByText('参数配置 · ComfyUI')).toBeInTheDocument()

    // Confirm switching saved template discards dirty edit and loads new template values
    await user.selectOptions(tplSelect, 'tpl_comfyui_alt')
    await user.click(await screen.findByRole('button', { name: '放弃修改' }))
    await waitFor(() => {
      expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('9001')
    })

    // Dirty again -> route leave prompts and confirms
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '9002' } })
    await act(async () => {
      await router.navigate('/templates')
    })
    expect(await screen.findByText('放弃未保存的部署参数？')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '放弃修改' }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/templates')
    })
  })

  it('creates a new template with draftName on 另存为新模板并部署 without modifying selectedTemplate', async () => {
    const user = userEvent.setup()
    const createSpy = vi.spyOn(api, 'createTemplate')
    const updateSpy = vi.spyOn(api, 'updateTemplate')
    const deploySpy = vi.spyOn(api, 'createDeployment')

    renderWithDataRouter('/deploy')
    expect(await screen.findByText('参数配置 · ComfyUI')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('port'), { target: { value: '8666' } })
    const nameInput = await screen.findByLabelText(/新模板名称/)
    await user.type(nameInput, 'ComfyUI Flux 8666 Copy')

    await user.click(screen.getByRole('button', { name: '另存为新模板并部署' }))

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'ComfyUI Flux 8666 Copy',
          kind: 'comfyui',
          parameters: { port: 8666 },
        }),
      )
      expect(updateSpy).not.toHaveBeenCalled()
      expect(deploySpy).toHaveBeenCalledWith({
        session_id: 'sess_pilot_01',
        template_id: expect.stringMatching(/^tpl_created_/),
      })
    })
  })

  it('guards TemplatesPage editor modal close on Cancel and Escape when dirty, and closes immediately when clean', async () => {
    const user = userEvent.setup()
    renderWithDataRouter('/templates')

    expect(await screen.findByText('ComfyUI Flux Studio')).toBeInTheDocument()

    // Open new template dialog and close immediately while clean
    await user.click(screen.getByRole('button', { name: /新建模板/ }))
    expect(await screen.findByText('新建部署模板')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByText('新建部署模板')).not.toBeInTheDocument()
    })

    // Reopen, edit name -> dirty -> Cancel shows discard confirmation
    await user.click(screen.getByRole('button', { name: /新建模板/ }))
    const nameInput = await screen.findByLabelText(/模板名称/)
    await user.type(nameInput, '未保存草稿')
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(await screen.findByText('放弃未保存的模板修改？')).toBeInTheDocument()

    // Keep editing preserves modal and input value
    await user.click(screen.getByRole('button', { name: '继续编辑' }))
    expect(screen.getByLabelText(/模板名称/)).toHaveValue('未保存草稿')

    // Escape key also triggers discard confirmation, then confirm closes modal
    await user.keyboard('{Escape}')
    expect(await screen.findByText('放弃未保存的模板修改？')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '放弃修改' }))

    await waitFor(() => {
      expect(screen.queryByText('新建部署模板')).not.toBeInTheDocument()
    })
  })

  it('warns and disables deletion in TemplatesPage when template is bound to an enabled daily auto-schedule', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getAutoSchedule').mockResolvedValue(makeAutoSchedule({ enabled: true }))

    renderWithDataRouter('/templates')
    expect(await screen.findByText('ComfyUI Flux Studio')).toBeInTheDocument()

    // Templates order: tpl_clean (0), tpl_comfyui (1), tpl_minimax_h3 (2), tpl_comfyui_alt (3)
    const moreButtons = screen.getAllByRole('button', { name: '更多操作' })
    await user.click(moreButtons[1])
    await user.click(await screen.findByRole('button', { name: '删除' }))

    expect(await screen.findByText(/该模板已绑定到已启用的每日自动定时调度/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDisabled()
  })

  it('warns about clearing binding and allows deletion when bound daily auto-schedule is disabled', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getAutoSchedule').mockResolvedValue(makeAutoSchedule({ enabled: false }))

    renderWithDataRouter('/templates')
    expect(await screen.findByText('ComfyUI Flux Studio')).toBeInTheDocument()

    const moreButtons = screen.getAllByRole('button', { name: '更多操作' })
    await user.click(moreButtons[1])
    await user.click(await screen.findByRole('button', { name: '删除' }))

    expect(
      await screen.findByText(/该模板已关联至每日自动定时（当前未启用）/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认删除' })).toBeEnabled()
  })
})
