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

export interface PolicyNumericFieldProps {
  policy: Policy
  onUpdatePolicy: (patch: Partial<Policy>) => void
  onFieldValidityChange?: (field: string, isValid: boolean, error: string | null) => void
  resetToken?: number
  id?: string
  label?: string
  placeholder?: string
  fallback?: number
  disabled?: boolean
}

export interface PolicyMaxWaitFieldProps extends PolicyNumericFieldProps {
  children?: React.ReactNode
}

export interface PolicyRetryCapFieldProps extends PolicyNumericFieldProps {
  error?: string | null
}

function PolicyNumberFieldShell({
  id,
  label,
  field,
  onFieldValidityChange,
  children,
  ...inputProps
}: {
  id?: string
  label: string
  field: string
  onFieldValidityChange?: (field: string, isValid: boolean, error: string | null) => void
  children?: React.ReactNode
} & Omit<React.ComponentProps<typeof NumberInput>, 'id' | 'className' | 'onValidityChange'>) {
  const generatedId = React.useId()
  const resolvedId = id ?? generatedId

  return (
    <div>
      <Label htmlFor={resolvedId}>{label}</Label>
      <NumberInput
        id={resolvedId}
        className="mono-num"
        onValidityChange={(isValid, err) => onFieldValidityChange?.(field, isValid, err)}
        {...inputProps}
      />
      {children}
    </div>
  )
}

export function PolicyMaxWaitField({
  policy,
  onUpdatePolicy,
  label = '最大等待时间 (分钟)',
  ...shared
}: PolicyMaxWaitFieldProps) {
  return (
    <PolicyNumberFieldShell
      {...shared}
      label={label}
      field="max_wait_seconds"
      min={POLICY_BOUNDS.maxWaitMinutes.min}
      step={10}
      integer
      unit="分钟"
      value={secondsToMinutes(policy.max_wait_seconds)}
      onValueChange={(minutes) => onUpdatePolicy({ max_wait_seconds: minutesToSeconds(minutes) })}
    />
  )
}

export function PolicyMaxRateField({
  policy,
  onUpdatePolicy,
  label = '最高费率 (CU/h)',
  placeholder = '不限制（留空）',
  fallback = 0,
  ...shared
}: PolicyNumericFieldProps) {
  return (
    <PolicyNumberFieldShell
      {...shared}
      label={label}
      placeholder={placeholder}
      fallback={fallback}
      field="max_cu_per_hour"
      min={POLICY_BOUNDS.maxCuPerHour.min}
      step={0.5}
      zeroAsEmpty
      unit="CU/h"
      value={policy.max_cu_per_hour ?? 0}
      onValueChange={(rate) => onUpdatePolicy({ max_cu_per_hour: rate > 0 ? rate : null })}
    />
  )
}

export function PolicyMinVramField({
  policy,
  onUpdatePolicy,
  label = '全局最低显存 (GB)',
  placeholder = '不限制',
  fallback = 0,
  ...shared
}: PolicyNumericFieldProps) {
  return (
    <PolicyNumberFieldShell
      {...shared}
      label={label}
      placeholder={placeholder}
      fallback={fallback}
      field="min_vram_mib"
      min={POLICY_BOUNDS.minVramGb.min}
      step={1}
      integer
      zeroAsEmpty
      unit="GB"
      value={mibToGb(policy.min_vram_mib)}
      onValueChange={(gb) => onUpdatePolicy({ min_vram_mib: gbToMib(gb) })}
    />
  )
}

export function PolicyRetryInitialField({
  policy,
  onUpdatePolicy,
  label = '初始重试间隔 (秒)',
  ...shared
}: PolicyNumericFieldProps) {
  return (
    <PolicyNumberFieldShell
      {...shared}
      label={label}
      field="retry_initial_seconds"
      min={POLICY_BOUNDS.retryInitialSeconds.min}
      integer
      unit="秒"
      value={policy.retry.initial_seconds}
      onValueChange={(next) =>
        onUpdatePolicy({ retry: { ...policy.retry, initial_seconds: next } })
      }
    />
  )
}

export function PolicyRetryCapField({
  policy,
  onUpdatePolicy,
  label = '最大退避上限 (秒)',
  error,
  ...shared
}: PolicyRetryCapFieldProps) {
  const resolvedError =
    error !== undefined ? error : validatePolicy(policy).errors.retry_cap_seconds

  return (
    <PolicyNumberFieldShell
      {...shared}
      label={label}
      field="retry_cap_seconds"
      min={POLICY_BOUNDS.retryCapSeconds.min}
      integer
      unit="秒"
      error={resolvedError}
      value={policy.retry.cap_seconds}
      onValueChange={(next) => onUpdatePolicy({ retry: { ...policy.retry, cap_seconds: next } })}
    />
  )
}

export function PolicyRetryMultiplierField({
  policy,
  onUpdatePolicy,
  label = '退避倍率',
  ...shared
}: PolicyNumericFieldProps) {
  return (
    <PolicyNumberFieldShell
      {...shared}
      label={label}
      field="retry_multiplier"
      min={POLICY_BOUNDS.retryMultiplier.min}
      max={POLICY_BOUNDS.retryMultiplier.max}
      step={0.1}
      hint={RETRY_MULTIPLIER_HINT}
      value={policy.retry.multiplier}
      onValueChange={(next) => onUpdatePolicy({ retry: { ...policy.retry, multiplier: next } })}
    />
  )
}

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
      <PolicyMaxWaitField
        policy={policy}
        onUpdatePolicy={onUpdatePolicy}
        onFieldValidityChange={onFieldValidityChange}
        resetToken={resetToken}
        id={maxWaitId}
      >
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
      </PolicyMaxWaitField>
      <PolicyMaxRateField
        policy={policy}
        onUpdatePolicy={onUpdatePolicy}
        onFieldValidityChange={onFieldValidityChange}
        resetToken={resetToken}
        id={maxRateId}
        placeholder={maxRatePlaceholder}
      />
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
          <PolicyMinVramField
            policy={policy}
            onUpdatePolicy={onUpdatePolicy}
            onFieldValidityChange={onFieldValidityChange}
            resetToken={resetToken}
            id={ids.minVram}
            placeholder={minVramPlaceholder}
          />
          <PolicyRetryInitialField
            policy={policy}
            onUpdatePolicy={onUpdatePolicy}
            onFieldValidityChange={onFieldValidityChange}
            resetToken={resetToken}
            id={ids.retryInit}
          />
          <PolicyRetryCapField
            policy={policy}
            onUpdatePolicy={onUpdatePolicy}
            onFieldValidityChange={onFieldValidityChange}
            resetToken={resetToken}
            id={ids.retryCap}
            error={policyValidation.errors.retry_cap_seconds}
          />
          <PolicyRetryMultiplierField
            policy={policy}
            onUpdatePolicy={onUpdatePolicy}
            onFieldValidityChange={onFieldValidityChange}
            resetToken={resetToken}
            id={ids.retryMult}
          />
        </div>
      ) : null}
    </div>
  )
}
