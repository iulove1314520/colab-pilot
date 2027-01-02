import type { Gpu } from '@/types/api'

export interface DailySchedulePrefill {
  timezone: string
  startTime: string
  endTime: string
  weekdays: number[]
  gpu: Gpu | null
  successRatio: number | null
  dayLabel: string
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

export function computeDefaultEndTime(startHour: number, durationHours = 2): string {
  const normalized = (((startHour + durationHours) % 24) + 24) % 24
  return `${String(normalized).padStart(2, '0')}:00`
}
