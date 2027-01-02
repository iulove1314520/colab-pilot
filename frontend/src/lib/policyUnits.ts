import type { Policy } from '@/types/api'

export const MIB_PER_GB = 1024
export const SECONDS_PER_MINUTE = 60
export const MIN_WAIT_MINUTES = 1

export interface RetryDefaults {
  readonly initial_seconds: number
  readonly cap_seconds: number
  readonly multiplier: number
}

export const DEFAULT_RETRY_CONFIG: RetryDefaults = {
  initial_seconds: 60,
  cap_seconds: 180,
  multiplier: 2.0,
}

export interface WaitPreset {
  label: string
  minutes: number
}

export const WAIT_PRESETS: readonly WaitPreset[] = [
  { label: '30 分钟', minutes: 30 },
  { label: '2 小时', minutes: 120 },
  { label: '4 小时', minutes: 240 },
]

/**
 * Converts a user-entered VRAM threshold in GB to integer MiB for Policy API requests.
 */
export function gbToMib(gb: number): number {
  if (!Number.isFinite(gb) || gb <= 0) return 0
  return Math.round(gb * MIB_PER_GB)
}

/**
 * Converts a Policy API `min_vram_mib` threshold to display GB.
 */
export function mibToGb(mib: number): number {
  if (!Number.isFinite(mib) || mib <= 0) return 0
  return Math.round(mib / MIB_PER_GB)
}

/**
 * Converts a user-entered wait duration in minutes to `max_wait_seconds` (minimum 60s).
 */
export function minutesToSeconds(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes < MIN_WAIT_MINUTES) {
    return MIN_WAIT_MINUTES * SECONDS_PER_MINUTE
  }
  return Math.round(minutes * SECONDS_PER_MINUTE)
}

/**
 * Converts `max_wait_seconds` to display minutes (minimum 1 minute).
 */
export function secondsToMinutes(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < SECONDS_PER_MINUTE) {
    return MIN_WAIT_MINUTES
  }
  return Math.round(seconds / SECONDS_PER_MINUTE)
}

export function formatAdvancedPolicySummary(
  policy: Policy,
  defaultRetry: RetryDefaults = DEFAULT_RETRY_CONFIG,
): string {
  const { initial_seconds, cap_seconds, multiplier } = policy.retry
  const isDefaultRetry =
    initial_seconds === defaultRetry.initial_seconds &&
    cap_seconds === defaultRetry.cap_seconds &&
    multiplier === defaultRetry.multiplier

  const retryLabel = isDefaultRetry
    ? `默认退避 ${initial_seconds}s–${cap_seconds}s`
    : `退避 ${initial_seconds}s–${cap_seconds}s (×${multiplier})`

  const globalVramGb = mibToGb(policy.min_vram_mib)
  const vramLabel = globalVramGb > 0 ? `全局显存 ≥ ${globalVramGb} GB` : '全局显存不限'

  return `${retryLabel} · ${vramLabel}`
}
