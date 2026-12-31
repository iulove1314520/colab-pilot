import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { PanelHeader } from '@/components/ui/Card'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { SessionsPage } from '@/pages/SessionsPage'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function getClassTokens(el: Element | null | undefined): string[] {
  return (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
}

function renderWithProviders(ui: React.ReactElement, route: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PanelHeader responsive action wrapping', () => {
  it('allows the action container to shrink and wrap below sm while keeping sm:shrink-0 on desktop', () => {
    const { container } = render(
      <PanelHeader
        title="实例详情"
        description="包含多个操作按钮的面板标题栏"
        action={<button type="button">操作</button>}
      />,
    )

    const headerEl = container.firstElementChild as HTMLElement
    expect(getClassTokens(headerEl)).toEqual(
      expect.arrayContaining(['flex', 'flex-wrap', 'items-center', 'justify-between']),
    )

    const actionButton = screen.getByRole('button', { name: '操作' })
    const actionSlot = actionButton.parentElement as HTMLElement
    const slotTokens = getClassTokens(actionSlot)

    expect(slotTokens).toEqual(
      expect.arrayContaining(['flex', 'min-w-0', 'max-w-full', 'flex-wrap', 'sm:shrink-0']),
    )
    expect(slotTokens).not.toContain('shrink-0')
  })

  it('omits the action wrapper when action is not provided', () => {
    const { container } = render(<PanelHeader title="仅标题面板" />)
    const headerEl = container.firstElementChild as HTMLElement
    expect(headerEl.children).toHaveLength(1)
  })
})

describe('SessionsPage & AnalyticsPage mobile toolbar wrapping', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('renders all four SessionsPage detail action buttons in a wrapping mobile-safe toolbar', async () => {
    const realGetSessions = api.getSessions.bind(api)
    vi.spyOn(api, 'getSessions').mockImplementation(async (params) => {
      const page = await realGetSessions(params)
      return {
        ...page,
        items: page.items.map((item, idx) =>
          idx === 0 ? { ...item, ownership: 'pilot' as const, status: 'unclaimed' as const } : item,
        ),
      }
    })

    renderWithProviders(<SessionsPage />, '/sessions')

    const refreshBtn = await screen.findByRole('button', { name: /刷新监控/ })
    const claimBtn = screen.getByRole('button', { name: /确认接管/ })
    const extendBtn = screen.getByRole('button', { name: /延长 60m/ })
    const stopBtn = screen.getByRole('button', { name: /停止实例/ })

    const buttons = [refreshBtn, claimBtn, extendBtn, stopBtn]
    for (const btn of buttons) {
      expect(btn).toBeInTheDocument()
      const tokens = getClassTokens(btn)
      expect(tokens).toEqual(expect.arrayContaining(['min-h-[36px]', 'sm:min-h-0']))
    }

    const toolbar = refreshBtn.parentElement as HTMLElement
    expect(claimBtn.parentElement).toBe(toolbar)
    expect(extendBtn.parentElement).toBe(toolbar)
    expect(stopBtn.parentElement).toBe(toolbar)

    const toolbarTokens = getClassTokens(toolbar)
    expect(toolbarTokens).toEqual(
      expect.arrayContaining(['flex', 'w-full', 'min-w-0', 'flex-wrap', 'gap-2', 'sm:w-auto']),
    )

    const panelHeaderActionSlot = toolbar.parentElement as HTMLElement
    const slotTokens = getClassTokens(panelHeaderActionSlot)
    expect(slotTokens).toEqual(
      expect.arrayContaining(['min-w-0', 'max-w-full', 'flex-wrap', 'sm:shrink-0']),
    )
    expect(slotTokens).not.toContain('shrink-0')
  })

  it('separates AnalyticsPage GPU selector and seven-item heatmap legend cleanly for mobile wrapping', async () => {
    renderWithProviders(<AnalyticsPage />, '/analytics')

    const gpuSelect = await screen.findByLabelText('热力图 GPU 筛选')
    // SelectField -> div.w-32 -> div.flex.items-center.gap-2 -> toolbarContainer
    const selectRow = gpuSelect.parentElement?.parentElement as HTMLElement
    const toolbarContainer = selectRow.parentElement as HTMLElement

    const legendLabels = [
      '无样本 (0)',
      '0%',
      '1–39%',
      '40–69%',
      '70–99%',
      '100%',
      '样本少 (1–4)',
    ]

    const legendItems = legendLabels.map((label) => within(toolbarContainer).getByText(label))
    const legendContainer = legendItems[0].parentElement as HTMLElement
    for (const item of legendItems) {
      expect(item.parentElement).toBe(legendContainer)
    }

    const legendTokens = getClassTokens(legendContainer)
    expect(legendTokens).toEqual(expect.arrayContaining(['flex', 'min-w-0', 'flex-wrap']))

    // GPU selector is grouped separately above the legend on mobile (flex-col -> sm:flex-row)
    expect(toolbarContainer.contains(gpuSelect)).toBe(true)
    expect(legendContainer.contains(gpuSelect)).toBe(false)

    const toolbarTokens = getClassTokens(toolbarContainer)
    expect(toolbarTokens).toEqual(
      expect.arrayContaining([
        'flex',
        'w-full',
        'min-w-0',
        'flex-col',
        'sm:w-auto',
        'sm:flex-row',
        'sm:flex-wrap',
      ]),
    )

    const panelHeaderActionSlot = toolbarContainer.parentElement as HTMLElement
    const slotTokens = getClassTokens(panelHeaderActionSlot)
    expect(slotTokens).toEqual(
      expect.arrayContaining(['min-w-0', 'max-w-full', 'flex-wrap', 'sm:shrink-0']),
    )
    expect(slotTokens).not.toContain('shrink-0')
  })
})
