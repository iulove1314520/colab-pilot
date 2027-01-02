import { TriangleAlert } from 'lucide-react'
import { GpuPriorityList } from '@/components/shared/GpuPriorityQueuePanel'
import {
  PolicyMaxRateField,
  PolicyMaxWaitField,
  PolicyMinVramField,
  PolicyRetryCapField,
  PolicyRetryInitialField,
  PolicyRetryMultiplierField,
} from '@/components/shared/PolicyNumericFields'
import { Badge } from '@/components/ui/Badge'
import { Callout } from '@/components/ui/Callout'
import {
  createDefaultCandidate,
  moveCandidate,
  updateCandidateMinVram,
} from '@/lib/policyUtils'
import { POLICY_BOUNDS } from '@/lib/policyValidation'
import { cn } from '@/lib/utils'
import type { Gpu, Policy } from '@/types/api'

const SUPPORTED_GPUS: readonly Gpu[] = ['G4', 'H100', 'A100', 'L4', 'T4']
const MAX_POLICY_CANDIDATES = POLICY_BOUNDS.maxCandidates

export interface DefaultPolicyEditorProps {
  policy: Policy
  disabled?: boolean
  resetToken?: number
  onChange: (next: Policy) => void
  onFieldValidityChange?: (field: string, isValid: boolean, error: string | null) => void
}

export function DefaultPolicyEditor({
  policy,
  disabled = false,
  resetToken,
  onChange,
  onFieldValidityChange,
}: DefaultPolicyEditorProps) {
  const selectedGpus = new Set(policy.priority.map((c) => c.gpu))
  const isEmptyPriority = policy.priority.length === 0
  const isOverLimit = policy.priority.length > MAX_POLICY_CANDIDATES

  const updatePolicy = (patch: Partial<Policy>) => {
    onChange({ ...policy, ...patch })
  }

  const handleToggleGpu = (gpu: Gpu) => {
    if (disabled) return
    if (selectedGpus.has(gpu)) {
      updatePolicy({
        priority: policy.priority.filter((c) => c.gpu !== gpu),
      })
      return
    }
    if (policy.priority.length >= MAX_POLICY_CANDIDATES) return
    updatePolicy({
      priority: [...policy.priority, createDefaultCandidate(gpu)],
    })
  }

  const handleMoveCandidate = (gpu: Gpu, direction: -1 | 1) => {
    if (disabled) return
    const index = policy.priority.findIndex((c) => c.gpu === gpu)
    const next = moveCandidate(policy.priority, index, direction)
    if (next) updatePolicy({ priority: next })
  }

  const handleUpdateCandidateVram = (gpu: Gpu, minVramMib: number) => {
    if (disabled) return
    updatePolicy({
      priority: updateCandidateMinVram(policy.priority, gpu, minVramMib),
    })
  }

  return (
    <div
      id="default-policy"
      className={cn(
        'scroll-mt-20 space-y-4 border-t border-border-subtle pt-4',
        disabled && 'opacity-75',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-text-primary">默认 GPU 顺位与退避策略</h3>
          <p className="mt-0.5 text-xs text-text-tertiary">
            未设置自定义策略的即时任务与每日定时调度将默认继承此配置
          </p>
        </div>
        {disabled ? <Badge tone="warn">当前已锁定</Badge> : null}
      </div>

      {/* Selectable GPU Chips */}
      <div className="space-y-2">
        <div
          role="group"
          aria-label="默认候选 GPU 列表"
          className="flex flex-wrap items-center gap-2"
        >
          {SUPPORTED_GPUS.map((gpu) => {
            const isSelected = selectedGpus.has(gpu)
            return (
              <button
                key={gpu}
                type="button"
                aria-pressed={isSelected}
                disabled={disabled}
                onClick={() => handleToggleGpu(gpu)}
                className={cn(
                  'cursor-pointer rounded-md border px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                  isSelected
                    ? 'border-accent bg-accent-muted text-accent-text'
                    : 'border-border-default bg-bg-inset text-text-secondary hover:border-border-strong hover:text-text-primary',
                )}
              >
                {gpu}
              </button>
            )
          })}
        </div>

        {isEmptyPriority || isOverLimit ? (
          <Callout tone="danger" role="alert" icon={<TriangleAlert className="h-3.5 w-3.5" />}>
            <span>
              {isEmptyPriority
                ? '请至少选择 1 个默认 GPU（最多 5 个）后再保存系统设置。'
                : '默认 GPU 顺位最多支持选择 5 个型号。'}
            </span>
          </Callout>
        ) : null}
      </div>

      {/* Ordered Priority Rows */}
      {policy.priority.length > 0 ? (
        <GpuPriorityList
          priority={policy.priority}
          variant="settings"
          disabled={disabled}
          resetToken={resetToken}
          ariaLabel="默认 GPU 优先级顺位"
          onMovePriority={handleMoveCandidate}
          onUpdateMinVram={handleUpdateCandidateVram}
          onFieldValidityChange={onFieldValidityChange}
        />
      ) : null}

      {/* Backoff, Wait, Rate, and Global VRAM Inputs */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <PolicyMaxWaitField
          policy={policy}
          onUpdatePolicy={updatePolicy}
          onFieldValidityChange={onFieldValidityChange}
          resetToken={resetToken}
          id="set-policy-max-wait"
          label="最大等待时间（分钟）"
          fallback={120}
          disabled={disabled}
        />

        <PolicyRetryInitialField
          policy={policy}
          onUpdatePolicy={updatePolicy}
          onFieldValidityChange={onFieldValidityChange}
          resetToken={resetToken}
          id="set-policy-retry-init"
          label="初始重试间隔（秒）"
          fallback={60}
          disabled={disabled}
        />

        <PolicyRetryCapField
          policy={policy}
          onUpdatePolicy={updatePolicy}
          onFieldValidityChange={onFieldValidityChange}
          resetToken={resetToken}
          id="set-policy-retry-cap"
          label="最大退避上限（秒）"
          fallback={180}
          disabled={disabled}
        />

        <PolicyRetryMultiplierField
          policy={policy}
          onUpdatePolicy={updatePolicy}
          onFieldValidityChange={onFieldValidityChange}
          resetToken={resetToken}
          id="set-policy-retry-mult"
          label="退避倍率"
          fallback={2}
          disabled={disabled}
        />

        <PolicyMaxRateField
          policy={policy}
          onUpdatePolicy={updatePolicy}
          onFieldValidityChange={onFieldValidityChange}
          resetToken={resetToken}
          id="set-policy-max-rate"
          label="最高费率（CU/h）"
          placeholder="不限制（留空）"
          fallback={0}
          disabled={disabled}
        />

        <PolicyMinVramField
          policy={policy}
          onUpdatePolicy={updatePolicy}
          onFieldValidityChange={onFieldValidityChange}
          resetToken={resetToken}
          id="set-policy-min-vram"
          label="全局最低显存（GB）"
          placeholder="不限制"
          fallback={0}
          disabled={disabled}
        />
      </div>
    </div>
  )
}
