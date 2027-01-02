import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import {
  formatAdvancedPolicySummary,
  gbToMib,
  mibToGb,
  minutesToSeconds,
  secondsToMinutes,
  WAIT_PRESETS,
} from '@/components/scheduler/schedulerUnits'
import { Badge } from '@/components/ui/Badge'
import { Label } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import {
  POLICY_BOUNDS,
  RETRY_MULTIPLIER_HINT,
  validatePolicy,
} from '@/lib/policyValidation'
import { cn } from '@/lib/utils'
import type { Policy } from '@/types/api'

export interface PolicyTimingBudgetFieldsProps {
  policy: Policy
  onUpdatePolicy: (patch: Partial<Policy>) => void
  onFieldValidityChange?: (field: string, isValid: boolean, error: string | null) => void
  resetToken?: number
  maxWaitId: string
  maxRateId: string
  maxRatePlaceholder?: string
  showWaitPresets?: boolean
}

export function PolicyTimingBudgetFields({
  policy,
  onUpdatePolicy,
  onFieldValidityChange,
  resetToken,
  maxWaitId,
  maxRateId,
  maxRatePlaceholder = '不限制（留空）',
  showWaitPresets = false,
}: PolicyTimingBudgetFieldsProps) {
  const waitMinutes = secondsToMinutes(policy.max_wait_seconds)

  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <Label htmlFor={maxWaitId}>最大等待时间 (分钟)</Label>
        <NumberInput
          id={maxWaitId}
          min={POLICY_BOUNDS.maxWaitMinutes.min}
          step={10}
          integer
          unit="分钟"
          resetToken={resetToken}
          className="mono-num"
          value={waitMinutes}
          onValueChange={(minutes) =>
            onUpdatePolicy({ max_wait_seconds: minutesToSeconds(minutes) })
          }
          onValidityChange={(isValid, err) =>
            onFieldValidityChange?.('max_wait_seconds', isValid, err)
          }
        />
        {showWaitPresets ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {WAIT_PRESETS.map((preset) => {
              const isActive = waitMinutes === preset.minutes
              return (
                <button
                  key={preset.minutes}
                  type="button"
                  onClick={() => {
                    onUpdatePolicy({
                      max_wait_seconds: minutesToSeconds(preset.minutes),
                    })
                  }}
                  className={cn(
                    'cursor-pointer rounded border px-2 py-0.5 text-caption transition-colors',
                    isActive
                      ? 'border-accent bg-accent-muted font-medium text-accent-text'
                      : 'border-border-subtle bg-bg-subtle/60 text-text-secondary hover:text-text-primary',
                  )}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>
      <div>
        <Label htmlFor={maxRateId}>最高费率 (CU/h)</Label>
        <NumberInput
          id={maxRateId}
          min={POLICY_BOUNDS.maxCuPerHour.min}
          step={0.5}
          fallback={0}
          zeroAsEmpty
          unit="CU/h"
          resetToken={resetToken}
          placeholder={maxRatePlaceholder}
          className="mono-num"
          value={policy.max_cu_per_hour ?? 0}
          onValueChange={(rate) =>
            onUpdatePolicy({
              max_cu_per_hour: rate > 0 ? rate : null,
            })
          }
          onValidityChange={(isValid, err) =>
            onFieldValidityChange?.('max_cu_per_hour', isValid, err)
          }
        />
      </div>
    </div>
  )
}

export interface PolicyAdvancedFieldsIds {
  section: string
  minVram: string
  retryInit: string
  retryCap: string
  retryMult: string
}

export interface PolicyAdvancedFieldsSectionProps {
  policy: Policy
  onUpdatePolicy: (patch: Partial<Policy>) => void
  onFieldValidityChange?: (field: string, isValid: boolean, error: string | null) => void
  resetToken?: number
  ids: PolicyAdvancedFieldsIds
  title: string
  minVramPlaceholder: string
  variant?: 'default' | 'compact'
}

export function PolicyAdvancedFieldsSection({
  policy,
  onUpdatePolicy,
  onFieldValidityChange,
  resetToken,
  ids,
  title,
  minVramPlaceholder,
  variant = 'default',
}: PolicyAdvancedFieldsSectionProps) {
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const globalVramGb = mibToGb(policy.min_vram_mib)
  const isCompact = variant === 'compact'
  const policyValidation = validatePolicy(policy)
  const hasAdvancedError = Boolean(
    policyValidation.errors.min_vram_mib ||
      policyValidation.errors.retry_initial_seconds ||
      policyValidation.errors.retry_cap_seconds ||
      policyValidation.errors.retry_multiplier,
  )

  return (
    <div className={isCompact ? undefined : 'space-y-2.5'}>
      <button
        type="button"
        aria-expanded={advancedOpen}
        aria-controls={ids.section}
        onClick={() => setAdvancedOpen((prev) => !prev)}
        className={cn(
          'flex w-full cursor-pointer items-center justify-between border text-left transition-colors hover:bg-bg-subtle',
          hasAdvancedError ? 'border-status-danger/60' : 'border-border-default',
          isCompact
            ? 'rounded-md bg-bg-inset/70 px-2.5 py-2'
            : 'rounded-lg bg-bg-subtle/60 px-3 py-2.5',
        )}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-text-primary">
            <span>{title}</span>
            {hasAdvancedError ? <Badge tone="danger">待修正</Badge> : null}
          </div>
          <div className="mt-0.5 truncate text-caption text-text-tertiary">
            {formatAdvancedPolicySummary(policy)}
          </div>
        </div>
        <ChevronRight
          className={cn(
            'ml-2 h-4 w-4 shrink-0 text-text-tertiary transition-transform',
            advancedOpen && 'rotate-90',
          )}
          aria-hidden="true"
        />
      </button>

      {advancedOpen ? (
        <div
          id={ids.section}
          className={cn(
            'grid grid-cols-2 gap-3 border border-border-subtle',
            isCompact
              ? 'mt-2 rounded-md bg-bg-inset/40 p-2.5'
              : 'rounded-lg bg-bg-subtle/40 p-3',
          )}
        >
          <div>
            <Label htmlFor={ids.minVram}>全局最低显存 (GB)</Label>
            <NumberInput
              id={ids.minVram}
              min={POLICY_BOUNDS.minVramGb.min}
              step={1}
              fallback={0}
              integer
              zeroAsEmpty
              unit="GB"
              resetToken={resetToken}
              placeholder={minVramPlaceholder}
              className="mono-num"
              value={globalVramGb}
              onValueChange={(gb) => onUpdatePolicy({ min_vram_mib: gbToMib(gb) })}
              onValidityChange={(isValid, err) =>
                onFieldValidityChange?.('min_vram_mib', isValid, err)
              }
            />
          </div>
          <div>
            <Label htmlFor={ids.retryInit}>初始重试间隔 (秒)</Label>
            <NumberInput
              id={ids.retryInit}
              min={POLICY_BOUNDS.retryInitialSeconds.min}
              integer
              unit="秒"
              resetToken={resetToken}
              className="mono-num"
              value={policy.retry.initial_seconds}
              onValueChange={(next) =>
                onUpdatePolicy({
                  retry: { ...policy.retry, initial_seconds: next },
                })
              }
              onValidityChange={(isValid, err) =>
                onFieldValidityChange?.('retry_initial_seconds', isValid, err)
              }
            />
          </div>
          <div>
            <Label htmlFor={ids.retryCap}>最大退避上限 (秒)</Label>
            <NumberInput
              id={ids.retryCap}
              min={POLICY_BOUNDS.retryCapSeconds.min}
              integer
              unit="秒"
              resetToken={resetToken}
              error={policyValidation.errors.retry_cap_seconds}
              className="mono-num"
              value={policy.retry.cap_seconds}
              onValueChange={(next) =>
                onUpdatePolicy({
                  retry: { ...policy.retry, cap_seconds: next },
                })
              }
              onValidityChange={(isValid, err) =>
                onFieldValidityChange?.('retry_cap_seconds', isValid, err)
              }
            />
          </div>
          <div>
            <Label htmlFor={ids.retryMult}>退避倍率</Label>
            <NumberInput
              id={ids.retryMult}
              min={POLICY_BOUNDS.retryMultiplier.min}
              max={POLICY_BOUNDS.retryMultiplier.max}
              step={0.1}
              resetToken={resetToken}
              hint={RETRY_MULTIPLIER_HINT}
              className="mono-num"
              value={policy.retry.multiplier}
              onValueChange={(next) =>
                onUpdatePolicy({
                  retry: { ...policy.retry, multiplier: next },
                })
              }
              onValidityChange={(isValid, err) =>
                onFieldValidityChange?.('retry_multiplier', isValid, err)
              }
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
