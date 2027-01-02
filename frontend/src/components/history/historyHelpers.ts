import { toast } from 'sonner'
import { getHistoryStatusBadge } from '@/lib/domainLabels'
import { localDateExclusiveEndToIso, localDateStartToIso } from '@/lib/historyDateRange'
import { downloadFile, formatCu, formatDateTime, formatDurationSeconds } from '@/lib/utils'
import type { Gpu, HistoryItem, TaskState } from '@/types/api'

export interface HistoryRowViewModel {
  rowKey: string
  displayId: string
  region: string | null
  gpuLabel: string
  statusBadge: ReturnType<typeof getHistoryStatusBadge>
  waitLabel: string
  uptimeLabel: string
  measuredCuLabel: string
  createdAtLabel: string
  canReapply: boolean
  item: HistoryItem
}

export function mapHistoryRow(item: HistoryItem, idx: number): HistoryRowViewModel {
  const displayId = item.session?.id ?? item.task.id
  return {
    rowKey: displayId ?? `h-${idx}`,
    displayId,
    region: item.session?.region ?? null,
    gpuLabel: item.session?.gpu ?? item.task.current_gpu ?? '--',
    statusBadge: getHistoryStatusBadge(item.task.status),
    waitLabel: formatDurationSeconds(item.wait_seconds),
    uptimeLabel:
      item.session?.uptime_seconds != null
        ? formatDurationSeconds(item.session.uptime_seconds)
        : '--',
    measuredCuLabel: item.measured_cu !== null ? formatCu(item.measured_cu) : '不可用',
    createdAtLabel: item.task.created_at ? formatDateTime(item.task.created_at) : '--',
    canReapply: Boolean(item.task),
    item,
  }
}

function formatNullableNumber(value: number | null | undefined): string {
  return value != null ? String(value) : ''
}

export function exportHistoryCsv(items: HistoryItem[]): void {
  const headers = ['Task ID', 'Session ID', 'GPU', 'Status', 'Wait(s)', 'Uptime(s)', 'Measured CU']
  const rows = items.map((item) => [
    item.task?.id ?? '',
    item.session?.id ?? '',
    item.session?.gpu ?? item.task?.current_gpu ?? '',
    item.task?.status ?? item.session?.status ?? '',
    formatNullableNumber(item.wait_seconds),
    formatNullableNumber(item.session?.uptime_seconds),
    formatNullableNumber(item.measured_cu),
  ])
  const csv = [headers, ...rows]
    .map((line) => line.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))
    .join('\n')
  downloadFile(
    `colab-pilot-history-${new Date().toISOString().slice(0, 10)}.csv`,
    `\uFEFF${csv}`,
    'text/csv;charset=utf-8',
  )
  toast.success('已导出当前页历史记录 CSV')
}

export function buildHistoryQueryParams({
  page,
  pageSize,
  gpu,
  status,
  dateFrom,
  dateTo,
}: {
  page: number
  pageSize: number
  gpu: Gpu | 'ALL'
  status: TaskState | 'ALL'
  dateFrom: string
  dateTo: string
}) {
  return {
    limit: pageSize,
    offset: (page - 1) * pageSize,
    gpu: gpu === 'ALL' ? undefined : gpu,
    status: status === 'ALL' ? undefined : status,
    from: dateFrom ? localDateStartToIso(dateFrom) : undefined,
    to: dateTo ? localDateExclusiveEndToIso(dateTo) : undefined,
  }
}
