import { AUTO_SCHEDULE_OUTCOME_BADGE } from '@/lib/domainLabels'
import { DEFAULT_POLICY } from '@/stores/draftStore'
import type { AutoSchedule, AutoScheduleOutcome, Gpu, Policy } from '@/types/api'
import { createDefaultCandidate } from './policyUtils'
import { mibToGb } from './schedulerUnits'

export interface DailySchedulePrefill {
  timezone: string
  startTime: string
  endTime: string
  weekdays: number[]
  gpu: Gpu | null
  successRatio: number | null
  dayLabel: string
}

export interface DailyScheduleFormState {
  enabled: boolean
  timezone: string
  start_time: string
  end_time: string
  weekdays: number[]
  useCustomPolicy: boolean
  customPolicy: Policy
  template_id: string | null
}

export interface DailyScheduleValidationResult {
  valid: boolean
  startEndError: string | null
  weekdaysError: string | null
  timezoneError: string | null
}

export const ISO_WEEKDAYS: ReadonlyArray<{ iso: number; label: string }> = [
  { iso: 1, label: '周一' },
  { iso: 2, label: '周二' },
  { iso: 3, label: '周三' },
  { iso: 4, label: '周四' },
  { iso: 5, label: '周五' },
  { iso: 6, label: '周六' },
  { iso: 7, label: '周日' },
]

export const COMMON_TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Asia/Shanghai', label: 'Asia/Shanghai (UTC+8)' },
  { value: 'Asia/Taipei', label: 'Asia/Taipei (UTC+8)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (UTC+9)' },
  { value: 'UTC', label: 'UTC (UTC+0)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (PT)' },
  { value: 'America/New_York', label: 'America/New_York (ET)' },
  { value: 'Europe/London', label: 'Europe/London (UK)' },
]

export function detectBrowserTimezone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (tz && tz.length <= 64 && !tz.startsWith('/') && !tz.includes('..')) {
      return tz
    }
  } catch {
    // Ignore Intl errors and fall back
  }
  return undefined
}

export function getBrowserTimezone(fallback = 'Asia/Shanghai'): string {
  return detectBrowserTimezone() ?? fallback
}

export function buildTimezoneOptions(extraTimezones: Array<string | undefined | null>): Array<{
  value: string
  label: string
}> {
  const seen = new Set<string>()
  const options: Array<{ value: string; label: string }> = []
  for (const tz of COMMON_TIMEZONES) {
    seen.add(tz.value)
    options.push(tz)
  }
  for (const tz of extraTimezones) {
    if (tz && !seen.has(tz)) {
      seen.add(tz)
      options.unshift({ value: tz, label: tz })
    }
  }
  return options
}

export function isOvernightWindow(startTime: string, endTime: string): boolean {
  if (!startTime || !endTime) return false
  return endTime < startTime
}

export function computeDefaultEndTime(startHour: number, durationHours = 2): string {
  const normalized = ((startHour + durationHours) % 24 + 24) % 24
  return `${String(normalized).padStart(2, '0')}:00`
}

export function normalizeWeekdays(weekdays: number[]): number[] {
  const valid = weekdays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
  return Array.from(new Set(valid)).sort((a, b) => a - b)
}

export function validateDailyScheduleForm(
  form: Pick<DailyScheduleFormState, 'timezone' | 'start_time' | 'end_time' | 'weekdays'>,
): DailyScheduleValidationResult {
  const timezoneError = form.timezone.trim() ? null : '请选择有效的 IANA 时区'
  const startEndError =
    form.start_time === form.end_time ? '开始时间与结束时间不能相同' : null
  const weekdaysError =
    normalizeWeekdays(form.weekdays).length === 0 ? '请至少选择一个生效星期' : null

  return {
    valid: !timezoneError && !startEndError && !weekdaysError,
    startEndError,
    weekdaysError,
    timezoneError,
  }
}

export function formatTimeInTimezone(isoString: string, timezone: string): string {
  try {
    const date = new Date(isoString)
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date)
  } catch {
    return isoString
  }
}

export function formatWindowRange(
  startIso: string | null,
  endIso: string | null,
  timezone: string,
): string {
  if (!startIso || !endIso) return '--'
  const startText = formatTimeInTimezone(startIso, timezone)
  try {
    const endTimeOnly = new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(endIso))
    return `${startText} - ${endTimeOnly}`
  } catch {
    return `${startText} - ${endIso}`
  }
}

export function getOutcomeDisplay(outcome: AutoScheduleOutcome | null): {
  label: string
  tone: 'active' | 'warn' | 'danger' | 'neutral'
} {
  if (!outcome) {
    return { label: '暂无执行记录', tone: 'neutral' }
  }
  return AUTO_SCHEDULE_OUTCOME_BADGE[outcome]
}

export function isReadOnlyUnsupportedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const record = error as { status?: unknown; code?: unknown }
  return record.status === 501 || record.code === 'unsupported'
}

export function clonePolicy(policy: Policy): Policy {
  return {
    ...policy,
    priority: policy.priority.map((c) => ({ ...c })),
    retry: { ...policy.retry },
  }
}

export function buildPrefillPolicy(basePolicy: Policy, gpu: Gpu | null): Policy {
  const copy = clonePolicy(basePolicy)
  if (!gpu) return copy
  const existing = copy.priority.find((c) => c.gpu === gpu)
  const targetCandidate = existing ?? createDefaultCandidate(gpu)
  return {
    ...copy,
    priority: [targetCandidate],
  }
}

export function formatGpuChain(policy: Policy): string {
  if (policy.priority.length === 0) return '未选择 GPU'
  return policy.priority.map((c) => c.gpu).join(' → ')
}

export function formatGpuChainWithVram(policy: Policy): string {
  if (policy.priority.length === 0) return '未选择 GPU'
  return policy.priority
    .map((c) => {
      const vramGb = mibToGb(c.min_vram_mib)
      return vramGb > 0 ? `${c.gpu} (≥${vramGb} GB)` : c.gpu
    })
    .join(' → ')
}

export function formFromSchedule(
  schedule: AutoSchedule,
  fallbackPolicy: Policy = DEFAULT_POLICY,
): DailyScheduleFormState {
  return {
    enabled: schedule.enabled,
    timezone: schedule.timezone,
    start_time: schedule.start_time,
    end_time: schedule.end_time,
    weekdays: normalizeWeekdays(schedule.weekdays),
    useCustomPolicy: schedule.policy !== null,
    customPolicy: schedule.policy ? clonePolicy(schedule.policy) : clonePolicy(fallbackPolicy),
    template_id: schedule.template_id ?? null,
  }
}

export function applyPrefillToForm(
  baseForm: DailyScheduleFormState,
  prefill: DailySchedulePrefill,
  draftPolicy: Policy,
): DailyScheduleFormState {
  const nextWeekdays = normalizeWeekdays(prefill.weekdays)
  const hasGpu = prefill.gpu !== null
  return {
    ...baseForm,
    timezone: prefill.timezone,
    start_time: prefill.startTime,
    end_time: prefill.endTime,
    weekdays: nextWeekdays.length > 0 ? nextWeekdays : baseForm.weekdays,
    useCustomPolicy: hasGpu ? true : baseForm.useCustomPolicy,
    customPolicy: hasGpu
      ? buildPrefillPolicy(draftPolicy, prefill.gpu)
      : baseForm.customPolicy,
  }
}

export function formatPrefillBannerText(prefill: DailySchedulePrefill): string {
  const gpuPart = prefill.gpu ? ` · NVIDIA ${prefill.gpu}` : ''
  const ratePart =
    prefill.successRatio !== null
      ? ` · 历史成功率 ${Math.round(prefill.successRatio * 100)}%`
      : ''
  return `已从数据分析 7×24 热力图预填窗口：${prefill.dayLabel} ${prefill.startTime} - ${prefill.endTime} (${prefill.timezone})${gpuPart}${ratePart}`
}
