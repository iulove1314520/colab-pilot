import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { SchemaForm } from '@/components/deploy/SchemaForm'
import { NumberInput, type NumberInputProps } from '@/components/ui/NumberInput'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { DEFAULT_SCHEDULER_DRAFT, useDraftStore } from '@/stores/draftStore'
import type { JsonSchemaObject, ScalarParamValue } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function ControlledNumberInput({
  initialValue,
  onCommitSpy,
  ...props
}: Omit<NumberInputProps, 'value' | 'onValueChange'> & {
  initialValue: number
  onCommitSpy?: (next: number) => void
}) {
  const [value, setValue] = React.useState(initialValue)
  return (
    <div>
      <NumberInput
        aria-label="numeric-field"
        value={value}
        onValueChange={(next) => {
          setValue(next)
          onCommitSpy?.(next)
        }}
        {...props}
      />
      <button type="button" onClick={() => setValue(999)}>
        external-set
      </button>
    </div>
  )
}

function renderWithProviders(ui: React.ReactElement, initialEntries: string[] = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('NumberInput unit behavior', () => {
  it('allows clearing and multi-digit typing without mid-keystroke clamping or snapping', async () => {
    const user = userEvent.setup()
    const onCommit = vi.fn()
    render(
      <ControlledNumberInput
        initialValue={120}
        min={15}
        fallback={120}
        integer
        onCommitSpy={onCommit}
      />,
    )

    const input = screen.getByLabelText('numeric-field')
    expect(input).toHaveValue(120)

    await user.clear(input)
    expect(input).toHaveValue(null)
    expect(onCommit).not.toHaveBeenCalled()

    await user.type(input, '2')
    expect(input).toHaveValue(2)
    expect(onCommit).not.toHaveBeenCalled()

    await user.type(input, '40')
    expect(input).toHaveValue(240)
    expect(onCommit).toHaveBeenLastCalledWith(240)

    await user.tab()
    expect(input).toHaveValue(240)
  })

  it('clamps below-min, above-max, and fractional values on blur and Enter', async () => {
    const user = userEvent.setup()
    const onCommit = vi.fn()
    render(
      <ControlledNumberInput
        initialValue={2}
        min={1}
        max={5}
        step={0.1}
        fallback={2}
        onCommitSpy={onCommit}
      />,
    )

    const input = screen.getByLabelText('numeric-field')

    // Above max clamps on Enter while keeping focus
    await user.clear(input)
    await user.type(input, '8')
    expect(input).toHaveValue(8)
    await user.keyboard('{Enter}')
    expect(input).toHaveValue(5)
    expect(onCommit).toHaveBeenLastCalledWith(5)
    expect(input).toHaveFocus()

    // Below min clamps on blur
    await user.clear(input)
    await user.type(input, '0.2')
    expect(input).toHaveValue(0.2)
    await user.tab()
    expect(input).toHaveValue(1)
    expect(onCommit).toHaveBeenLastCalledWith(1)
  })

  it('restores fallback on empty or non-numeric draft when blurred or submitted with Enter', async () => {
    const user = userEvent.setup()
    const onCommit = vi.fn()
    render(
      <ControlledNumberInput
        initialValue={30}
        min={1}
        fallback={50}
        onCommitSpy={onCommit}
      />,
    )

    const input = screen.getByLabelText('numeric-field')

    // Empty draft restores fallback on blur
    await user.clear(input)
    expect(input).toHaveValue(null)
    await user.tab()
    expect(input).toHaveValue(50)
    expect(onCommit).toHaveBeenLastCalledWith(50)

    // Non-numeric / invalid raw change restores fallback on Enter
    await user.click(input)
    fireEvent.change(input, { target: { value: '' } })
    await user.keyboard('{Enter}')
    expect(input).toHaveValue(50)
  })

  it('preserves explicit 0 when min <= 0 even when fallback is non-zero', async () => {
    const user = userEvent.setup()
    const onCommit = vi.fn()
    render(
      <ControlledNumberInput
        initialValue={50}
        min={0}
        fallback={50}
        onCommitSpy={onCommit}
      />,
    )

    const input = screen.getByLabelText('numeric-field')
    await user.clear(input)
    await user.type(input, '0')
    expect(input).toHaveValue(0)
    expect(onCommit).toHaveBeenLastCalledWith(0)

    await user.tab()
    expect(input).toHaveValue(0)
  })

  it('syncs external value changes when unfocused without clobbering active edits', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <NumberInput aria-label="numeric-field" value={60} min={10} onValueChange={vi.fn()} />,
    )

    const input = screen.getByLabelText('numeric-field')
    expect(input).toHaveValue(60)

    // External update while unfocused syncs immediately
    rerender(
      <NumberInput aria-label="numeric-field" value={180} min={10} onValueChange={vi.fn()} />,
    )
    expect(input).toHaveValue(180)

    // While focused with a partial draft, external update does not overwrite the draft
    await user.clear(input)
    await user.type(input, '5')
    expect(input).toHaveValue(5)

    rerender(
      <NumberInput aria-label="numeric-field" value={240} min={10} onValueChange={vi.fn()} />,
    )
    expect(input).toHaveValue(5)

    // Blurring commits/clamps the user draft
    await user.tab()
    expect(input).toHaveValue(240)
  })

  it('supports zeroAsEmpty mode for optional threshold fields', async () => {
    const user = userEvent.setup()
    const onCommit = vi.fn()
    render(
      <ControlledNumberInput
        initialValue={0}
        min={0}
        fallback={0}
        integer
        zeroAsEmpty
        onCommitSpy={onCommit}
      />,
    )

    const input = screen.getByLabelText('numeric-field')
    expect(input).toHaveValue(null)

    await user.type(input, '24')
    expect(input).toHaveValue(24)
    expect(onCommit).toHaveBeenLastCalledWith(24)

    await user.clear(input)
    expect(input).toHaveValue(null)
    expect(onCommit).toHaveBeenLastCalledWith(0)

    await user.tab()
    expect(input).toHaveValue(null)
  })
})

describe('SettingsPage and SchedulerPage NumberInput integration', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    useDraftStore.setState({
      schedulerDraft: DEFAULT_SCHEDULER_DRAFT,
      lastSubmittedScheduler: null,
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('allows entering 0 for reserve_cu without snapping to 50 and submits 0 on Save', async () => {
    fetchHandle.restore()
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const user = userEvent.setup()
    renderWithProviders(<SettingsPage />, ['/settings'])

    const reserveInput = await screen.findByLabelText('最低余额保护（CU）')
    const runMinsInput = screen.getByLabelText('默认运行时长（分钟）')
    expect(reserveInput).toHaveValue(50)

    // Enter 0 for reserve_cu -> stays 0 on blur
    await user.clear(reserveInput)
    expect(reserveInput).toHaveValue(null)
    await user.type(reserveInput, '0')
    expect(reserveInput).toHaveValue(0)
    await user.tab()
    expect(reserveInput).toHaveValue(0)

    // Below-min run_minutes clamps to 15 on blur
    await user.clear(runMinsInput)
    await user.type(runMinsInput, '5')
    expect(runMinsInput).toHaveValue(5)
    await user.tab()
    expect(runMinsInput).toHaveValue(15)

    // Save submits reserve_cu: 0 and clamped run_minutes: 15
    await user.click(screen.getByRole('button', { name: /保存设置/ }))

    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/settings',
      )
      expect(putReqs).toHaveLength(1)
      expect(putReqs[0].body).toMatchObject({
        reserve_cu: 0,
        run_minutes: 15,
      })
    })
  })

  it('restores fallback 50 when reserve_cu is cleared and blurred', async () => {
    fetchHandle.restore()
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const user = userEvent.setup()
    renderWithProviders(<SettingsPage />, ['/settings'])

    const reserveInput = await screen.findByLabelText('最低余额保护（CU）')
    await user.clear(reserveInput)
    await user.type(reserveInput, '0')
    await user.tab()
    expect(reserveInput).toHaveValue(0)

    // Clearing to empty and blurring restores fallback 50
    await user.clear(reserveInput)
    expect(reserveInput).toHaveValue(null)
    await user.tab()
    expect(reserveInput).toHaveValue(50)
  })

  it('clamps retry.multiplier to max 5 on blur in both Immediate and Daily Auto-Schedule panels', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [], total: 0 })
    renderWithProviders(<SchedulerPage />, ['/scheduler'])

    // Immediate task advanced policy
    const disclosureBtn = await screen.findByRole('button', { name: /高级策略/ })
    await user.click(disclosureBtn)
    const multInput = screen.getByLabelText('退避倍率')
    await user.clear(multInput)
    await user.type(multInput, '8')
    expect(multInput).toHaveValue(8)
    await user.tab()
    expect(multInput).toHaveValue(5)

    // Daily Auto-Schedule custom policy
    await user.click(screen.getByRole('tab', { name: '每日自动定时' }))
    const overrideCheckbox = await screen.findByLabelText(/使用当前 GPU 顺位与策略覆盖默认设置/)
    await user.click(overrideCheckbox)

    const dailyWaitInput = screen.getByLabelText('最大等待时间 (分钟)')
    await user.clear(dailyWaitInput)
    expect(dailyWaitInput).toHaveValue(null)
    await user.type(dailyWaitInput, '45')
    expect(dailyWaitInput).toHaveValue(45)

    const dailyAdvancedBtn = screen.getByRole('button', { name: /高级策略/ })
    await user.click(dailyAdvancedBtn)
    const dailyMultInput = screen.getByLabelText('退避倍率')
    await user.clear(dailyMultInput)
    await user.type(dailyMultInput, '9')
    expect(dailyMultInput).toHaveValue(9)
    await user.keyboard('{Enter}')
    expect(dailyMultInput).toHaveValue(5)
  })

  it('uses NumberInput for max_cu_per_hour and maps cleared or zero values back to null in both scheduler panels', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [], total: 0 })
    renderWithProviders(<SchedulerPage />, ['/scheduler'])

    // Immediate panel max_cu_per_hour
    const immediateRateInput = await screen.findByLabelText('最高费率 (CU/h)')
    expect(immediateRateInput).toHaveValue(null)
    await user.type(immediateRateInput, '3.5')
    expect(useDraftStore.getState().schedulerDraft.policy.max_cu_per_hour).toBe(3.5)

    // Clearing stores null rather than 0
    await user.clear(immediateRateInput)
    await user.tab()
    expect(immediateRateInput).toHaveValue(null)
    expect(useDraftStore.getState().schedulerDraft.policy.max_cu_per_hour).toBeNull()

    // Negative values clamp to 0 on blur and map to null
    await user.type(immediateRateInput, '-2')
    await user.tab()
    expect(immediateRateInput).toHaveValue(null)
    expect(useDraftStore.getState().schedulerDraft.policy.max_cu_per_hour).toBeNull()

    // Daily Auto-Schedule panel custom policy max_cu_per_hour
    await user.click(screen.getByRole('tab', { name: '每日自动定时' }))
    const overrideCheckbox = await screen.findByLabelText(/使用当前 GPU 顺位与策略覆盖默认设置/)
    await user.click(overrideCheckbox)

    const dailyRateInput = screen.getByLabelText('最高费率 (CU/h)')
    expect(dailyRateInput).toHaveValue(null)
    await user.type(dailyRateInput, '2.5')
    expect(dailyRateInput).toHaveValue(2.5)
    await user.clear(dailyRateInput)
    await user.tab()
    expect(dailyRateInput).toHaveValue(null)

    // Saving daily schedule sends max_cu_per_hour: null (not 0)
    await user.click(screen.getByRole('button', { name: /保存每日定时调度/ }))
    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/scheduler/schedule',
      )
      expect(putReqs).toHaveLength(1)
      expect(
        (putReqs[0].body as { policy?: { max_cu_per_hour?: unknown } }).policy?.max_cu_per_hour,
      ).toBeNull()
    })
  })
})

describe('SchemaForm NumberInput, helper text, and regex placeholder hygiene', () => {
  const sampleSchema: JsonSchemaObject = {
    type: 'object',
    required: ['model_file'],
    properties: {
      precision: {
        type: 'string',
        title: '精度模式',
        enum: ['auto', 'fp16'],
        default: 'auto',
        description: '选择推理精度以平衡速度与显存占用',
      },
      context_size: {
        type: 'integer',
        title: '上下文长度',
        minimum: 512,
        maximum: 131072,
        default: 4096,
        description: '单次对话支持的最大 Token 数',
      },
      batch_size: {
        type: 'integer',
        title: '批大小',
        minimum: 4,
        maximum: 64,
        description: '未指定默认值时应回退到最小值',
      },
      model_file: {
        type: 'string',
        title: '模型文件名',
        pattern: '^[A-Za-z0-9_][A-Za-z0-9._-]*\\.gguf$',
        description: '仅支持 GGUF 格式的权重文件名',
      },
    },
  }

  function ControlledSchemaForm({
    initialValues = { precision: 'auto', context_size: 4096, model_file: '' },
  }: {
    initialValues?: Record<string, ScalarParamValue>
  }) {
    const [values, setValues] = React.useState<Record<string, ScalarParamValue>>(initialValues)
    return (
      <div>
        <SchemaForm schema={sampleSchema} values={values} onChange={setValues} />
        <output data-testid="schema-values">{JSON.stringify(values)}</output>
      </div>
    )
  }

  it('renders prop.description for enum, numeric, and string fields and omits raw regex placeholders', () => {
    render(<ControlledSchemaForm />)

    expect(screen.getByText('选择推理精度以平衡速度与显存占用')).toBeInTheDocument()
    expect(screen.getByText('单次对话支持的最大 Token 数')).toBeInTheDocument()
    expect(screen.getByText('仅支持 GGUF 格式的权重文件名')).toBeInTheDocument()

    const modelInput = screen.getByLabelText(/模型文件名/)
    expect(modelInput).not.toHaveAttribute('placeholder')
  })

  it('clamps numeric values on blur and falls back cleanly when prop.default is omitted', async () => {
    const user = userEvent.setup()
    render(<ControlledSchemaForm />)

    const contextInput = screen.getByLabelText('上下文长度')
    expect(contextInput).toHaveValue(4096)

    // Below minimum clamps to 512 on blur
    await user.clear(contextInput)
    await user.type(contextInput, '100')
    expect(contextInput).toHaveValue(100)
    await user.tab()
    expect(contextInput).toHaveValue(512)

    // Clearing restores default fallback 4096 on blur
    await user.clear(contextInput)
    await user.tab()
    expect(contextInput).toHaveValue(4096)

    // Field without prop.default falls back to prop.minimum (4)
    const batchInput = screen.getByLabelText('批大小')
    expect(batchInput).toHaveValue(4)
    await user.clear(batchInput)
    await user.type(batchInput, '128')
    await user.tab()
    expect(batchInput).toHaveValue(64)

    const output = JSON.parse(screen.getByTestId('schema-values').textContent ?? '{}') as Record<
      string,
      ScalarParamValue
    >
    expect(output.context_size).toBe(4096)
    expect(output.batch_size).toBe(64)
  })
})
