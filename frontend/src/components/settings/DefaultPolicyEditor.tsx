import { ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react'
import {
  gbToMib,
  mibToGb,
  minutesToSeconds,
  secondsToMinutes,
} from '@/components/scheduler/schedulerUnits'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Label } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { Tooltip } from '@/components/ui/Tooltip'
import {
  POLICY_BOUNDS,
  RETRY_MULTIPLIER_HINT,
  validatePolicy,
} from '@/lib/policyValidation'
import { cn } from '@/lib/utils'
import type { Candidate, Gpu, Policy } from '@/types/api'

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
  const waitMinutes = secondsToMinutes(policy.max_wait_seconds)
  const globalVramGb = mibToGb(policy.min_vram_mib)
  const isEmptyPriority = policy.priority.length === 0
  const isOverLimit = policy.priority.length > MAX_POLICY_CANDIDATES
  const policyValidation = validatePolicy(policy)
  const reportValidity = (field: string) => (isValid: boolean, error: string | null) =>
    onFieldValidityChange?.(field, isValid, error)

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
    const nextCandidate: Candidate = {
      gpu,
      min_vram_mib: gpu === 'A100' ? 80000 : 0,
    }
    updatePolicy({
      priority: [...policy.priority, nextCandidate],
    })
  }

  const handleMoveCandidate = (index: number, direction: -1 | 1) => {
    if (disabled) return
    const target = index + direction
    if (target < 0 || target >= policy.priority.length) return
    const next = [...policy.priority]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    updatePolicy({ priority: next })
  }

  const handleUpdateCandidateVram = (gpu: Gpu, gb: number) => {
    if (disabled) return
    updatePolicy({
      priority: policy.priority.map((c) =>
        c.gpu === gpu ? { ...c, min_vram_mib: gbToMib(gb) } : c,
      ),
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
        <div className="space-y-2" aria-label="默认 GPU 优先级顺位">
          {policy.priority.map((candidate, index) => {
            const vramGb = mibToGb(candidate.min_vram_mib)
            return (
              <div
                key={candidate.gpu}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-bg-inset/60 px-3.5 py-2 text-xs"
              >
                <span className="mono-num font-medium text-text-primary">
                  P{index + 1} · NVIDIA {candidate.gpu}
                </span>

                <div className="flex items-center gap-2">
                  <div className="flex items-center rounded border border-border-default bg-bg-surface focus-within:border-accent focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent">
                    <NumberInput
                      min={POLICY_BOUNDS.minVramGb.min}
                      step={1}
                      fallback={0}
                      integer
                      zeroAsEmpty
                      unit="GB"
                      hideErrorMessage
                      resetToken={resetToken}
                      disabled={disabled}
                      placeholder="不限"
                      aria-label={`${candidate.gpu} 最低显存 (GB)`}
                      value={vramGb}
                      onValueChange={(gb) => handleUpdateCandidateVram(candidate.gpu, gb)}
                      onValidityChange={reportValidity(`candidate_vram_${candidate.gpu}`)}
                      className="mono-num h-auto min-h-0 w-16 rounded-none border-0 bg-transparent px-2 py-1 text-right text-xs focus:border-transparent"
                    />
                    <span className="pr-2 text-caption text-text-tertiary">GB</span>
                  </div>

                  <div className="flex items-center gap-1">
                    <Tooltip content="上移" disabled={disabled || index === 0}>
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon"
                        aria-label={`上移 ${candidate.gpu}`}
                        disabled={disabled || index === 0}
                        onClick={() => handleMoveCandidate(index, -1)}
                        className="h-7 w-7"
                      >
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    <Tooltip
                      content="下移"
                      disabled={disabled || index === policy.priority.length - 1}
                    >
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon"
                        aria-label={`下移 ${candidate.gpu}`}
                        disabled={disabled || index === policy.priority.length - 1}
                        onClick={() => handleMoveCandidate(index, 1)}
                        className="h-7 w-7"
                      >
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {/* Backoff, Wait, Rate, and Global VRAM Inputs */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div>
          <Label htmlFor="set-policy-max-wait">最大等待时间（分钟）</Label>
          <NumberInput
            id="set-policy-max-wait"
            className="mono-num"
            min={POLICY_BOUNDS.maxWaitMinutes.min}
            step={10}
            fallback={120}
            integer
            unit="分钟"
            resetToken={resetToken}
            disabled={disabled}
            value={waitMinutes}
            onValueChange={(minutes) =>
              updatePolicy({ max_wait_seconds: minutesToSeconds(minutes) })
            }
            onValidityChange={reportValidity('max_wait_seconds')}
          />
        </div>

        <div>
          <Label htmlFor="set-policy-retry-init">初始重试间隔（秒）</Label>
          <NumberInput
            id="set-policy-retry-init"
            className="mono-num"
            min={POLICY_BOUNDS.retryInitialSeconds.min}
            fallback={60}
            integer
            unit="秒"
            resetToken={resetToken}
            disabled={disabled}
            value={policy.retry.initial_seconds}
            onValueChange={(next) =>
              updatePolicy({
                retry: { ...policy.retry, initial_seconds: next },
              })
            }
            onValidityChange={reportValidity('retry_initial_seconds')}
          />
        </div>

        <div>
          <Label htmlFor="set-policy-retry-cap">最大退避上限（秒）</Label>
          <NumberInput
            id="set-policy-retry-cap"
            className="mono-num"
            min={POLICY_BOUNDS.retryCapSeconds.min}
            fallback={180}
            integer
            unit="秒"
            resetToken={resetToken}
            error={policyValidation.errors.retry_cap_seconds}
            disabled={disabled}
            value={policy.retry.cap_seconds}
            onValueChange={(next) =>
              updatePolicy({
                retry: { ...policy.retry, cap_seconds: next },
              })
            }
            onValidityChange={reportValidity('retry_cap_seconds')}
          />
        </div>

        <div>
          <Label htmlFor="set-policy-retry-mult">退避倍率</Label>
          <NumberInput
            id="set-policy-retry-mult"
            className="mono-num"
            min={POLICY_BOUNDS.retryMultiplier.min}
            max={POLICY_BOUNDS.retryMultiplier.max}
            step={0.1}
            fallback={2}
            resetToken={resetToken}
            hint={RETRY_MULTIPLIER_HINT}
            disabled={disabled}
            value={policy.retry.multiplier}
            onValueChange={(next) =>
              updatePolicy({
                retry: { ...policy.retry, multiplier: next },
              })
            }
            onValidityChange={reportValidity('retry_multiplier')}
          />
        </div>

        <div>
          <Label htmlFor="set-policy-max-rate">最高费率（CU/h）</Label>
          <NumberInput
            id="set-policy-max-rate"
            className="mono-num"
            min={POLICY_BOUNDS.maxCuPerHour.min}
            step={0.5}
            fallback={0}
            zeroAsEmpty
            unit="CU/h"
            resetToken={resetToken}
            placeholder="不限制（留空）"
            disabled={disabled}
            value={policy.max_cu_per_hour ?? 0}
            onValueChange={(rate) =>
              updatePolicy({
                max_cu_per_hour: rate > 0 ? rate : null,
              })
            }
            onValidityChange={reportValidity('max_cu_per_hour')}
          />
        </div>

        <div>
          <Label htmlFor="set-policy-min-vram">全局最低显存（GB）</Label>
          <NumberInput
            id="set-policy-min-vram"
            className="mono-num"
            min={POLICY_BOUNDS.minVramGb.min}
            step={1}
            fallback={0}
            integer
            zeroAsEmpty
            unit="GB"
            resetToken={resetToken}
            placeholder="不限制"
            disabled={disabled}
            value={globalVramGb}
            onValueChange={(gb) => updatePolicy({ min_vram_mib: gbToMib(gb) })}
            onValidityChange={reportValidity('min_vram_mib')}
          />
        </div>
      </div>
    </div>
  )
}
