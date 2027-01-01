const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function parseCalendarDate(dateStr: string): [number, number, number] | null {
  const match = ISO_DATE_RE.exec(dateStr)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const probe = new Date(year, month - 1, day, 0, 0, 0, 0)
  if (
    Number.isNaN(probe.getTime()) ||
    probe.getFullYear() !== year ||
    probe.getMonth() !== month - 1 ||
    probe.getDate() !== day
  ) {
    return null
  }
  return [year, month, day]
}

/**
 * Convert a local calendar date (`YYYY-MM-DD`) to local midnight (`00:00:00.000`)
 * serialized as a UTC RFC 3339 ISO string for the backend inclusive `from` bound.
 */
export function localDateStartToIso(dateStr: string): string | undefined {
  const parts = parseCalendarDate(dateStr)
  if (!parts) return undefined
  const [year, month, day] = parts
  return new Date(year, month - 1, day, 0, 0, 0, 0).toISOString()
}

/**
 * Convert a local calendar date (`YYYY-MM-DD`) to the next day's local midnight
 * (`00:00:00.000`) serialized as a UTC RFC 3339 ISO string for the backend
 * exclusive `to` bound (`at < end`), preserving exact local day lengths across DST.
 */
export function localDateExclusiveEndToIso(dateStr: string): string | undefined {
  const parts = parseCalendarDate(dateStr)
  if (!parts) return undefined
  const [year, month, day] = parts
  return new Date(year, month - 1, day + 1, 0, 0, 0, 0).toISOString()
}

/**
 * Format the detected browser local timezone offset for display in the History filter bar,
 * e.g. `本地时区 · UTC+8`, `本地时区 · UTC-8`, `本地时区 · UTC+5:30`, `本地时区 · UTC+0`.
 */
export function formatLocalTimezoneLabel(referenceDate: Date = new Date()): string {
  const offsetMinutes = -referenceDate.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const absMinutes = Math.abs(offsetMinutes)
  const hours = Math.floor(absMinutes / 60)
  const minutes = absMinutes % 60
  const formattedOffset =
    minutes === 0 ? `UTC${sign}${hours}` : `UTC${sign}${hours}:${String(minutes).padStart(2, '0')}`
  return `本地时区 · ${formattedOffset}`
}
