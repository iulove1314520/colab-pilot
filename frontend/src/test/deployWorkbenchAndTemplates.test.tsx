import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { AppRoutes } from '@/App'
import { PluginSchemaCatalog } from '@/components/deploy/PluginSchemaCatalog'
import { useDraftStore } from '@/stores/draftStore'
import type { PluginSchema } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

const FIVE_BUILTIN_SCHEMAS: PluginSchema[] = [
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
        model_dir: { type: 'string', title: '模型目录', default: '/workspace/models/comfyui' },
        port: { type: 'integer', title: '启动端口', default: 8188, minimum: 1024, maximum: 65535 },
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
        resolution: { type: 'string', title: '输出分辨率', default: '720p' },
      },
    },
  },
  {
    kind: 'llama_cpp',
    source: 'pilot',
    can_save: true,
    deployable: true,
    needs: ['hf_token'],
    parameters_schema: {
      type: 'object',
      properties: {
        model: { type: 'string', title: '模型路径', default: 'llama-3.gguf' },
        ctx_size: { type: 'integer', title: '上下文长度', default: 4096 },
        port: { type: 'integer', title: '监听端口', default: 8080 },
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
        workdir: { type: 'string', title: '工作目录', default: '/workspace' },
        port: { type: 'integer', title: '服务端口', default: 8888 },
      },
    },
  },
]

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

describe('Compact PluginSchemaCatalog and rebalanced DeployPage split', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    localStorage.clear()
    useDraftStore.setState({
      deploySelectedSessionId: '',
      deploySelectedTemplateId: '',
      deploySelectedKind: '',
    })
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('renders all 5 built-in app kinds in a compact horizontal strip with param counts, deployability badges, and credential indicators', async () => {
    const user = userEvent.setup()
    const onSelectKind = vi.fn()

    render(
      <PluginSchemaCatalog
        schemas={FIVE_BUILTIN_SCHEMAS}
        selectedKind="comfyui"
        isMockProvider
        onSelectKind={onSelectKind}
      />,
    )

    const strip = screen.getByRole('region', { name: '应用类型选择' })
    const buttons = within(strip).getAllByRole('button')
    expect(buttons).toHaveLength(5)

    expect(within(strip).getByRole('button', { name: /纯净 GPU/ })).toHaveTextContent('0 项')
    expect(within(strip).getByRole('button', { name: /ComfyUI/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(strip).getByRole('button', { name: /ComfyUI/ })).toHaveTextContent('2 项')
    expect(within(strip).getByRole('button', { name: /ComfyUI/ })).toHaveTextContent('仅模拟可部署')

    const minimaxBtn = within(strip).getByRole('button', { name: /MiniMax H3 Video Studio/ })
    expect(minimaxBtn).toHaveTextContent('1 项')
    expect(minimaxBtn).toHaveTextContent('仅保存草稿')
    expect(minimaxBtn).toHaveTextContent('需凭据：Hugging Face 访问令牌')

    const llamaBtn = within(strip).getByRole('button', { name: /llama\.cpp/ })
    expect(llamaBtn).toHaveTextContent('3 项')
    expect(llamaBtn).toHaveTextContent('需凭据：Hugging Face 访问令牌')

    const jupyterBtn = within(strip).getByRole('button', { name: /Jupyter Notebook/ })
    expect(jupyterBtn).toHaveTextContent('2 项')

    await user.click(llamaBtn)
    expect(onSelectKind).toHaveBeenCalledWith('llama_cpp')
  })

  it('renders DeployConfigPanel and DeploymentProgressPanel side-by-side inside a 12-column desktop split below the app selector strip', async () => {
    vi.spyOn(api, 'getPluginSchemas').mockResolvedValue({
      items: FIVE_BUILTIN_SCHEMAS,
      total: FIVE_BUILTIN_SCHEMAS.length,
    })

    renderAppAt('/deploy')

    const appStrip = await screen.findByRole('region', { name: '应用类型选择' })
    expect(within(appStrip).getAllByRole('button')).toHaveLength(5)

    const configHeading = screen.getByText(/参数配置 · /)
    const progressHeading = screen.getByText('部署分阶段进度与实时日志')
    const splitContainer = configHeading.closest('.lg\\:grid-cols-12')
    expect(splitContainer).not.toBeNull()
    expect(splitContainer).toContainElement(progressHeading)

    // 7-stage progress and LogViewer are rendered inside the right progress panel
    expect(screen.getByText('获取运行时')).toBeInTheDocument()
    expect(screen.getByRole('log', { name: /部署日志/ })).toBeInTheDocument()
  })
})

describe('Structured TemplatesPage search, filtering, parameter chips, and overflow actions', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    localStorage.clear()
    fetchHandle = installApiFetchMock({
      extraTemplates: [
        {
          id: 'tpl_llama_prod',
          name: 'Llama 3 8B 推理',
          kind: 'llama_cpp',
          parameters: { model: 'llama-3-8b-q4.gguf', ctx_size: 8192, port: 8080 },
          plugin: null,
          is_default: false,
          updated_at: new Date().toISOString(),
        },
      ],
    })
    vi.spyOn(api, 'getPluginSchemas').mockResolvedValue({
      items: FIVE_BUILTIN_SCHEMAS,
      total: FIVE_BUILTIN_SCHEMAS.length,
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('filters templates by search query (name and parameter values) and app-kind chips with a clear empty state', async () => {
    const user = userEvent.setup()
    renderAppAt('/templates')

    expect(await screen.findByText('ComfyUI Flux Studio')).toBeInTheDocument()
    expect(screen.getByText('Llama 3 8B 推理')).toBeInTheDocument()

    // Search by parameter value (8192)
    const searchInput = screen.getByRole('textbox', { name: '搜索模板' })
    await user.type(searchInput, '8192')
    expect(screen.getByText('Llama 3 8B 推理')).toBeInTheDocument()
    expect(screen.queryByText('ComfyUI Flux Studio')).not.toBeInTheDocument()

    // Clear search and filter by app-kind chip
    await user.click(screen.getByRole('button', { name: '清空搜索' }))
    expect(screen.getByText('ComfyUI Flux Studio')).toBeInTheDocument()

    const filterGroup = screen.getByRole('group', { name: '按应用类型筛选' })
    await user.click(within(filterGroup).getByRole('button', { name: 'ComfyUI' }))
    expect(screen.getByText('ComfyUI Flux Studio')).toBeInTheDocument()
    expect(screen.queryByText('Llama 3 8B 推理')).not.toBeInTheDocument()

    // Non-matching filter shows empty state with reset button
    await user.click(within(filterGroup).getByRole('button', { name: 'Jupyter Notebook' }))
    expect(screen.getByText('没有匹配的部署模板')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '重置筛选条件' }))
    expect(screen.getByText('ComfyUI Flux Studio')).toBeInTheDocument()
    expect(screen.getByText('Llama 3 8B 推理')).toBeInTheDocument()
  })

  it('renders structured schema-labeled parameter chips with expandable raw JSON and consolidates card actions into 2 visible buttons plus overflow menu', async () => {
    const user = userEvent.setup()
    const copySpy = vi.spyOn(api, 'copyTemplate')
    const defaultSpy = vi.spyOn(api, 'setDefaultTemplate')

    renderAppAt('/templates')

    const llamaTitle = await screen.findByText('Llama 3 8B 推理')
    const llamaCard = llamaTitle.closest('div.rounded-lg') as HTMLElement
    expect(llamaCard).not.toBeNull()

    // Structured parameter chips use schema property titles
    const paramsContainer = within(llamaCard).getByLabelText('模板参数')
    expect(paramsContainer).toHaveTextContent('模型路径')
    expect(paramsContainer).toHaveTextContent('llama-3-8b-q4.gguf')
    expect(paramsContainer).toHaveTextContent('上下文长度')
    expect(paramsContainer).toHaveTextContent('8192')
    expect(paramsContainer).toHaveTextContent('监听端口')
    expect(paramsContainer).toHaveTextContent('8080')

    // Expandable raw JSON debugging view exists
    expect(within(llamaCard).getByText('查看原始 JSON')).toBeInTheDocument()

    // At most 2 visible action buttons (去部署 + 编辑) plus 1 overflow menu trigger (更多操作)
    const visibleButtons = within(llamaCard).getAllByRole('button')
    expect(visibleButtons).toHaveLength(3)
    expect(within(llamaCard).getByRole('button', { name: /去部署/ })).toBeInTheDocument()
    expect(within(llamaCard).getByRole('button', { name: /编辑/ })).toBeInTheDocument()
    expect(within(llamaCard).getByRole('button', { name: '更多操作' })).toBeInTheDocument()

    // Overflow menu exposes set default, copy, export, and delete
    await user.click(within(llamaCard).getByRole('button', { name: '更多操作' }))
    expect(await screen.findByRole('button', { name: '设为默认' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导出' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '复制' }))
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledWith('tpl_llama_prod')
    })

    await user.click(screen.getByRole('button', { name: '设为默认' }))
    await waitFor(() => {
      expect(defaultSpy).toHaveBeenCalledWith('tpl_llama_prod')
    })
  })
})
