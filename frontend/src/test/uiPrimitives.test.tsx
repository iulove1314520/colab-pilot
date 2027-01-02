import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from '@/components/ui/DataTable'
import { Drawer, DrawerContent } from '@/components/ui/Drawer'
import { Checkbox, FileInput } from '@/components/ui/Input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs'
import { Tooltip, TooltipProvider } from '@/components/ui/Tooltip'
import { SchedulerPage } from '@/pages/SchedulerPage'

const PROD_TSX_FILES = import.meta.glob('/src/**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('Callout primitive', () => {
  it('renders all 5 semantic tones with default ARIA roles and optional slots', () => {
    const { rerender } = render(
      <Callout tone="info" icon={<span data-testid="callout-icon">i</span>} title="提示标题" action={<button type="button">操作</button>}>
        信息内容
      </Callout>,
    )

    const infoCallout = screen.getByRole('status')
    expect(infoCallout).toHaveTextContent('提示标题')
    expect(infoCallout).toHaveTextContent('信息内容')
    expect(within(infoCallout).getByTestId('callout-icon')).toBeInTheDocument()
    expect(within(infoCallout).getByRole('button', { name: '操作' })).toBeInTheDocument()

    rerender(<Callout tone="danger">危险告警</Callout>)
    expect(screen.getByRole('alert')).toHaveTextContent('危险告警')

    rerender(
      <Callout tone="warn" role="alert">
        升级为告警
      </Callout>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('升级为告警')

    rerender(<Callout tone="active">已激活状态</Callout>)
    expect(screen.getByRole('status')).toHaveTextContent('已激活状态')

    rerender(<Callout tone="neutral">中性提示</Callout>)
    expect(screen.getByRole('status')).toHaveTextContent('中性提示')
  })
})

describe('Drawer primitive', () => {
  function DrawerHarness({ side = 'right' }: { side?: 'left' | 'right' }) {
    const [open, setOpen] = React.useState(false)
    return (
      <>
        <Button type="button" onClick={() => setOpen(true)}>
          打开抽屉
        </Button>
        <Drawer open={open} onOpenChange={setOpen}>
          <DrawerContent
            side={side}
            title="抽屉标题"
            description="抽屉说明"
            closeLabel="关闭测试抽屉"
          >
            <p>抽屉主体内容</p>
          </DrawerContent>
        </Drawer>
      </>
    )
  }

  it('opens on trigger click, closes on close button or Escape, and restores focus to trigger', async () => {
    const user = userEvent.setup()
    render(<DrawerHarness side="right" />)

    const trigger = screen.getByRole('button', { name: '打开抽屉' })
    await user.click(trigger)

    const dialog = await screen.findByRole('dialog', { name: '抽屉标题' })
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByText('抽屉说明')).toBeInTheDocument()
    expect(within(dialog).getByText('抽屉主体内容')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: '关闭测试抽屉' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger)
    })

    await user.click(trigger)
    expect(await screen.findByRole('dialog', { name: '抽屉标题' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger)
    })
  })

  it('supports side="left" positioning classes', async () => {
    const user = userEvent.setup()
    render(<DrawerHarness side="left" />)

    await user.click(screen.getByRole('button', { name: '打开抽屉' }))
    const dialog = await screen.findByRole('dialog', { name: '抽屉标题' })
    expect(dialog.className).toContain('left-0')
  })
})

describe('DataTable primitive', () => {
  it('enforces scope="col" on every header cell and supports mobileView slot', () => {
    render(
      <DataTable mobileView={<div data-testid="mobile-slot">移动端卡片</div>}>
        <DataTableHeader>
          <tr>
            <DataTableHead>名称</DataTableHead>
            <DataTableHead align="right">耗时</DataTableHead>
          </tr>
        </DataTableHeader>
        <DataTableBody>
          <DataTableRow selected interactive>
            <DataTableCell>task-1</DataTableCell>
            <DataTableCell mono align="right">
              12s
            </DataTableCell>
          </DataTableRow>
        </DataTableBody>
      </DataTable>,
    )

    const headers = screen.getAllByRole('columnheader')
    expect(headers).toHaveLength(2)
    for (const header of headers) {
      expect(header).toHaveAttribute('scope', 'col')
    }
    expect(screen.getByTestId('mobile-slot')).toBeInTheDocument()
    expect(screen.getByRole('row', { selected: true })).toBeInTheDocument()
  })
})

describe('Tabs primitive', () => {
  function TabsHarness() {
    const [tab, setTab] = React.useState<'a' | 'b' | 'c'>('a')
    return (
      <Tabs value={tab} onValueChange={setTab} idPrefix="demo">
        <TabsList aria-label="演示选项卡">
          <TabsTrigger value="a">选项 A</TabsTrigger>
          <TabsTrigger value="b">选项 B</TabsTrigger>
          <TabsTrigger value="c">选项 C</TabsTrigger>
        </TabsList>
        <TabsContent value="a">面板 A 内容</TabsContent>
        <TabsContent value="b">面板 B 内容</TabsContent>
        <TabsContent value="c">面板 C 内容</TabsContent>
      </Tabs>
    )
  }

  it('implements roving tabIndex and ArrowRight/ArrowLeft/Home/End keyboard navigation', async () => {
    const user = userEvent.setup()
    render(<TabsHarness />)

    const tabA = screen.getByRole('tab', { name: '选项 A' })
    const tabB = screen.getByRole('tab', { name: '选项 B' })
    const tabC = screen.getByRole('tab', { name: '选项 C' })

    expect(tabA).toHaveAttribute('tabindex', '0')
    expect(tabB).toHaveAttribute('tabindex', '-1')
    expect(tabC).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('面板 A 内容')

    tabA.focus()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(tabB)
    expect(tabB).toHaveAttribute('aria-selected', 'true')
    expect(tabB).toHaveAttribute('tabindex', '0')
    expect(tabA).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('面板 B 内容')

    await user.keyboard('{End}')
    expect(document.activeElement).toBe(tabC)
    expect(tabC).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('面板 C 内容')

    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(tabA)
    expect(tabA).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(tabC)
    expect(tabC).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(tabA)
    expect(tabA).toHaveAttribute('aria-selected', 'true')
  })

  it('supports keyboard arrow-key tab navigation in SchedulerPage while keeping URL sync', async () => {
    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/scheduler']}>
          <SchedulerPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const immediateTab = screen.getByRole('tab', { name: '立即申请任务' })
    const dailyTab = screen.getByRole('tab', { name: '每日自动定时' })

    expect(immediateTab).toHaveAttribute('aria-selected', 'true')
    expect(immediateTab).toHaveAttribute('tabindex', '0')
    expect(dailyTab).toHaveAttribute('tabindex', '-1')

    immediateTab.focus()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(dailyTab)
    expect(dailyTab).toHaveAttribute('aria-selected', 'true')
    expect(dailyTab).toHaveAttribute('tabindex', '0')
    expect(immediateTab).toHaveAttribute('tabindex', '-1')

    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(immediateTab)
    expect(immediateTab).toHaveAttribute('aria-selected', 'true')
  })
})

describe('Popover primitive', () => {
  it('opens on trigger click and dismisses on Escape', async () => {
    const user = userEvent.setup()
    render(
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button">打开菜单</Button>
        </PopoverTrigger>
        <PopoverContent aria-label="测试菜单">
          <div>菜单项内容</div>
        </PopoverContent>
      </Popover>,
    )

    await user.click(screen.getByRole('button', { name: '打开菜单' }))
    expect(await screen.findByText('菜单项内容')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByText('菜单项内容')).not.toBeInTheDocument()
    })
  })
})

describe('Tooltip primitive', () => {
  it('opens on hover and keyboard focus, closes on Escape, and does not block button clicks', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip content="操作提示说明">
          <Button type="button" onClick={onClick}>
            图标按钮
          </Button>
        </Tooltip>
      </TooltipProvider>,
    )

    const button = screen.getByRole('button', { name: '图标按钮' })

    // Keyboard focus opens tooltip
    await user.tab()
    expect(document.activeElement).toBe(button)
    expect(await screen.findByRole('tooltip', { name: '操作提示说明' })).toBeInTheDocument()

    // Escape closes tooltip
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    })

    // Hover opens tooltip and click still fires cleanly
    await user.hover(button)
    expect(await screen.findByRole('tooltip', { name: '操作提示说明' })).toBeInTheDocument()

    await user.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})

describe('Checkbox and FileInput primitives', () => {
  it('forwards ref and change events on Checkbox and FileInput', async () => {
    const user = userEvent.setup()
    const onCheck = vi.fn()
    const onFile = vi.fn()
    const fileRef = React.createRef<HTMLInputElement>()

    render(
      <>
        <label>
          <Checkbox onChange={(e) => onCheck(e.target.checked)} />
          覆盖默认配置
        </label>
        <FileInput ref={fileRef} accept="application/json" data-testid="json-file" onChange={onFile} />
      </>,
    )

    const checkbox = screen.getByRole('checkbox', { name: '覆盖默认配置' })
    await user.click(checkbox)
    expect(onCheck).toHaveBeenCalledWith(true)

    expect(fileRef.current).toBeInstanceOf(HTMLInputElement)
    expect(fileRef.current?.type).toBe('file')
    const file = new File(['{}'], 'tpl.json', { type: 'application/json' })
    await user.upload(screen.getByTestId('json-file'), file)
    expect(onFile).toHaveBeenCalledTimes(1)
  })
})

describe('Static UI primitive adoption audit', () => {
  it('has zero direct @radix-ui/react-dialog or @radix-ui/react-popover imports, raw <table>, or raw <input outside components/ui', () => {
    const violations: string[] = []

    for (const [filePath, source] of Object.entries(PROD_TSX_FILES)) {
      if (filePath.includes('/test/') || filePath.startsWith('/src/components/ui/')) continue

      if (source.includes('@radix-ui/react-dialog')) {
        violations.push(`${filePath}: direct @radix-ui/react-dialog import`)
      }
      if (source.includes('@radix-ui/react-popover')) {
        violations.push(`${filePath}: direct @radix-ui/react-popover import`)
      }
      if (/<table\b/.test(source)) {
        violations.push(`${filePath}: raw <table> element`)
      }
      if (/<input\b/.test(source)) {
        violations.push(`${filePath}: raw <input> element`)
      }
    }

    expect(violations).toEqual([])
  })
})
