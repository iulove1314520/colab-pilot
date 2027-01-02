import * as React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import {
  PolicyAdvancedFieldsSection,
  PolicyTimingBudgetFields,
} from '@/components/scheduler/PolicyNumericFields'
import { DEFAULT_POLICY } from '@/stores/draftStore'
import type { Policy } from '@/types/api'

function ControlledHarness({
  initialPolicy = DEFAULT_POLICY,
  showWaitPresets = false,
  variant = 'default',
}: {
  initialPolicy?: Policy
  showWaitPresets?: boolean
  variant?: 'default' | 'compact'
}) {
  const [policy, setPolicy] = React.useState<Policy>(initialPolicy)
  const handleUpdate = (patch: Partial<Policy>) => {
    setPolicy((prev) => ({ ...prev, ...patch }))
  }

  return (
    <div>
      <PolicyTimingBudgetFields
        policy={policy}
        onUpdatePolicy={handleUpdate}
        maxWaitId="test-max-wait"
        maxRateId="test-max-rate"
        maxRatePlaceholder="不限制 (留空)"
        showWaitPresets={showWaitPresets}
      />
      <PolicyAdvancedFieldsSection
        policy={policy}
        onUpdatePolicy={handleUpdate}
        ids={{
          section: 'test-advanced-section',
          minVram: 'test-min-vram',
          retryInit: 'test-retry-init',
          retryCap: 'test-retry-cap',
          retryMult: 'test-retry-mult',
        }}
        title="高级策略 (重试退避与显存)"
        minVramPlaceholder="不限制"
        variant={variant}
      />
      <output data-testid="policy-json">{JSON.stringify(policy)}</output>
    </div>
  )
}

function readPolicy(): Policy {
  return JSON.parse(screen.getByTestId('policy-json').textContent ?? '{}') as Policy
}

describe('PolicyNumericFields', () => {
  it('updates wait time (with optional presets) and nullable max_cu_per_hour with preserved bounds', async () => {
    const user = userEvent.setup()
    render(<ControlledHarness showWaitPresets />)

    const waitInput = screen.getByLabelText('最大等待时间 (分钟)')
    const rateInput = screen.getByLabelText('最高费率 (CU/h)')

    expect(waitInput).toHaveAttribute('id', 'test-max-wait')
    expect(waitInput).toHaveAttribute('min', '1')
    expect(waitInput).toHaveAttribute('step', '10')
    expect(waitInput).toHaveValue(120)

    expect(rateInput).toHaveAttribute('id', 'test-max-rate')
    expect(rateInput).toHaveAttribute('min', '0')
    expect(rateInput).toHaveAttribute('step', '0.5')
    expect(rateInput).toHaveAttribute('placeholder', '不限制 (留空)')
    expect(rateInput).toHaveValue(null)

    await user.click(screen.getByRole('button', { name: '30 分钟' }))
    expect(readPolicy().max_wait_seconds).toBe(1800)

    await user.type(rateInput, '2.5')
    expect(readPolicy().max_cu_per_hour).toBe(2.5)

    await user.clear(rateInput)
    expect(readPolicy().max_cu_per_hour).toBeNull()
  })

  it('omits wait presets when showWaitPresets is false and expands advanced fields with bounds and unit conversions', async () => {
    const user = userEvent.setup()
    render(<ControlledHarness showWaitPresets={false} variant="compact" />)

    expect(screen.queryByRole('button', { name: '30 分钟' })).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: /高级策略/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAttribute('aria-controls', 'test-advanced-section')
    expect(screen.queryByLabelText('全局最低显存 (GB)')).not.toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    const vramInput = screen.getByLabelText('全局最低显存 (GB)')
    const retryInitInput = screen.getByLabelText('初始重试间隔 (秒)')
    const retryCapInput = screen.getByLabelText('最大退避上限 (秒)')
    const retryMultInput = screen.getByLabelText('退避倍率')

    expect(vramInput).toHaveAttribute('min', '0')
    expect(vramInput).toHaveAttribute('step', '1')
    expect(vramInput).toHaveAttribute('placeholder', '不限制')
    expect(retryInitInput).toHaveAttribute('min', '10')
    expect(retryCapInput).toHaveAttribute('min', '30')
    expect(retryMultInput).toHaveAttribute('min', '1')
    expect(retryMultInput).toHaveAttribute('max', '10')
    expect(retryMultInput).toHaveAttribute('step', '0.1')
    expect(screen.getByText('支持范围 1 - 10')).toBeInTheDocument()

    await user.type(vramInput, '24')
    await user.clear(retryInitInput)
    await user.type(retryInitInput, '45')
    await user.clear(retryCapInput)
    await user.type(retryCapInput, '240')
    await user.clear(retryMultInput)
    await user.type(retryMultInput, '1.5')

    const updated = readPolicy()
    expect(updated.min_vram_mib).toBe(24576)
    expect(updated.retry.initial_seconds).toBe(45)
    expect(updated.retry.cap_seconds).toBe(240)
    expect(updated.retry.multiplier).toBe(1.5)

    // Cross-field validation: cap_seconds < initial_seconds displays inline error
    await user.clear(retryInitInput)
    await user.type(retryInitInput, '200')
    await user.clear(retryCapInput)
    await user.type(retryCapInput, '180')
    expect(retryCapInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('须不小于初始重试间隔（200 秒）')).toBeInTheDocument()
  })
})
