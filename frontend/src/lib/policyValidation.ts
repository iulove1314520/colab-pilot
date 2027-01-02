import type { Policy } from '@/types/api'

export const POLICY_BOUNDS = {
  maxWaitMinutes: { min: 1 },
  retryInitialSeconds: { min: 10 },
  retryCapSeconds: { min: 30 },
  retryMultiplier: { min: 1, max: 10 },
  maxCuPerHour: { min: 0 },
  minVramGb: { min: 0 },
  maxCandidates: 5,
} as const

export const SETTINGS_BOUNDS = {
  runMinutes: { min: 15 },
  maxSessionCu: { min: 1 },
  reserveCu: { min: 0 },
  claimMinutes: { min: 1 },
} as const

export const RETRY_MULTIPLIER_HINT = `支持范围 ${POLICY_BOUNDS.retryMultiplier.min} - ${POLICY_BOUNDS.retryMultiplier.max}`

export type PolicyErrorKey =
  | 'priority'
  | 'max_wait_seconds'
  | 'retry_initial_seconds'
  | 'retry_cap_seconds'
  | 'retry_multiplier'
  | 'max_cu_per_hour'
  | 'min_vram_mib'

export type PolicyFieldErrors = Partial<Record<PolicyErrorKey, string>>

export interface PolicyValidationResult {
  valid: boolean
  errors: PolicyFieldErrors
  errorCount: number
}

function validateRetryFields(policy: Policy, errors: PolicyFieldErrors): void {
  const { initial_seconds, cap_seconds, multiplier } = policy.retry

  if (!Number.isFinite(initial_seconds) || initial_seconds < POLICY_BOUNDS.retryInitialSeconds.min) {
    errors.retry_initial_seconds = `须不小于 ${POLICY_BOUNDS.retryInitialSeconds.min} 秒`
  }

  if (!Number.isFinite(cap_seconds) || cap_seconds < POLICY_BOUNDS.retryCapSeconds.min) {
    errors.retry_cap_seconds = `须不小于 ${POLICY_BOUNDS.retryCapSeconds.min} 秒`
  } else if (Number.isFinite(initial_seconds) && cap_seconds < initial_seconds) {
    errors.retry_cap_seconds = `须不小于初始重试间隔（${initial_seconds} 秒）`
  }

  if (!Number.isFinite(multiplier) || multiplier < POLICY_BOUNDS.retryMultiplier.min) {
    errors.retry_multiplier = `须不小于 ${POLICY_BOUNDS.retryMultiplier.min}`
  } else if (multiplier > POLICY_BOUNDS.retryMultiplier.max) {
    errors.retry_multiplier = `须不大于 ${POLICY_BOUNDS.retryMultiplier.max}`
  }
}

export function validatePolicy(policy: Policy): PolicyValidationResult {
  const errors: PolicyFieldErrors = {}

  if (policy.priority.length === 0) {
    errors.priority = '请至少选择 1 个候选 GPU'
  } else if (policy.priority.length > POLICY_BOUNDS.maxCandidates) {
    errors.priority = `最多支持选择 ${POLICY_BOUNDS.maxCandidates} 个候选 GPU`
  }

  if (!Number.isFinite(policy.max_wait_seconds) || policy.max_wait_seconds < 60) {
    errors.max_wait_seconds = `须不小于 ${POLICY_BOUNDS.maxWaitMinutes.min} 分钟`
  }

  if (
    policy.max_cu_per_hour !== null &&
    (!Number.isFinite(policy.max_cu_per_hour) || policy.max_cu_per_hour <= 0)
  ) {
    errors.max_cu_per_hour = '须大于 0 CU/h 或留空表示不限制'
  }

  if (!Number.isFinite(policy.min_vram_mib) || policy.min_vram_mib < 0) {
    errors.min_vram_mib = '须不小于 0 GB'
  }

  validateRetryFields(policy, errors)

  const errorCount = Object.keys(errors).length
  return {
    valid: errorCount === 0,
    errors,
    errorCount,
  }
}

export function updateFieldErrorMap(
  prev: Record<string, string>,
  key: string,
  isValid: boolean,
  error: string | null,
): Record<string, string> {
  if (isValid || !error) {
    if (!(key in prev)) return prev
    const next = { ...prev }
    delete next[key]
    return next
  }
  if (prev[key] === error) return prev
  return { ...prev, [key]: error }
}

export function mergeValidationErrorMaps(
  ...maps: Array<Record<string, string | undefined | null> | undefined>
): Record<string, string> {
  const merged: Record<string, string> = {}
  for (const map of maps) {
    if (!map) continue
    for (const [key, value] of Object.entries(map)) {
      if (value) merged[key] = value
    }
  }
  return merged
}
