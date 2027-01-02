import { Badge } from '@/components/ui/Badge'
import { PanelBody } from '@/components/ui/Card'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from '@/components/ui/DataTable'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { getHistoryStatusBadge } from '@/lib/domainLabels'
import {
  formatCu,
  formatDateTime,
  formatDurationSeconds,
  getErrorMessage,
} from '@/lib/utils'
import type { HistoryItem } from '@/types/api'

interface RecentHistoryRowView {
  id: string
  gpu: string
  statusBadge: ReturnType<typeof getHistoryStatusBadge>
  waitLabel: string
  measuredCuLabel: string
  createdAtLabel: string
}

function toRecentHistoryRow(item: HistoryItem, idx: number): RecentHistoryRowView {
  const id = item.session?.id ?? item.task.id ?? `row-${idx}`
  const gpu = item.session?.gpu ?? item.task.current_gpu ?? '--'
  const statusBadge = getHistoryStatusBadge(item.task.status)
  const createdAt = item.task.created_at
  return {
    id,
    gpu,
    statusBadge,
    waitLabel: formatDurationSeconds(item.wait_seconds),
    measuredCuLabel: item.measured_cu !== null ? formatCu(item.measured_cu) : '不可用',
    createdAtLabel: createdAt ? formatDateTime(createdAt) : '--',
  }
}

function RecentHistoryMobileCards({ rows }: { rows: RecentHistoryRowView[] }) {
  return (
    <div
      data-testid="dashboard-history-mobile-cards"
      className="space-y-2.5 p-3.5 md:hidden"
    >
      {rows.map((row) => (
        <article
          key={row.id}
          className="space-y-2.5 rounded-lg border border-border-subtle bg-bg-inset/70 p-3 text-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="mono-num min-w-0 truncate font-medium text-text-primary">
              {row.id}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Badge tone="neutral" className="mono-num">
                {row.gpu}
              </Badge>
              <Badge tone={row.statusBadge.tone}>{row.statusBadge.label}</Badge>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="shrink-0 text-caption text-text-tertiary">等待时长</span>
              <span className="mono-num truncate text-text-secondary">{row.waitLabel}</span>
            </div>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="shrink-0 text-caption text-text-tertiary">实测消费</span>
              <span className="mono-num truncate text-text-primary">
                {row.measuredCuLabel}
              </span>
            </div>
            <div className="col-span-2 flex min-w-0 items-center justify-between gap-2 border-t border-border-subtle/70 pt-1.5">
              <span className="shrink-0 text-caption text-text-tertiary">创建时间</span>
              <span className="mono-num truncate text-text-tertiary">
                {row.createdAtLabel}
              </span>
            </div>
          </div>
        </article>
      ))}
    </div>
  )
}

export function RecentHistoryContent({
  items,
  isError,
  error,
  isFetching,
  onRetry,
}: {
  items: HistoryItem[]
  isError: boolean
  error: unknown
  isFetching: boolean
  onRetry: () => void
}) {
  if (isError) {
    return (
      <PanelBody>
        <InlineErrorBanner
          title="最近运行记录加载失败"
          message={getErrorMessage(error)}
          onRetry={onRetry}
          isRetrying={isFetching}
        />
      </PanelBody>
    )
  }

  if (items.length === 0) {
    return (
      <PanelBody>
        <EmptyState
          title="暂无历史记录"
          description="完成 GPU 调度或实例运行后，记录会自动汇总在此。"
        />
      </PanelBody>
    )
  }

  const rows = items.map(toRecentHistoryRow)

  return (
    <DataTable mobileView={<RecentHistoryMobileCards rows={rows} />}>
      <DataTableHeader>
        <tr>
          <DataTableHead>任务 / 实例 ID</DataTableHead>
          <DataTableHead>GPU</DataTableHead>
          <DataTableHead>状态</DataTableHead>
          <DataTableHead align="right">等待时长</DataTableHead>
          <DataTableHead align="right">实测消费</DataTableHead>
          <DataTableHead align="right">创建时间</DataTableHead>
        </tr>
      </DataTableHeader>
      <DataTableBody>
        {rows.map((row) => (
          <DataTableRow key={row.id}>
            <DataTableCell mono className="font-medium text-text-primary">
              {row.id}
            </DataTableCell>
            <DataTableCell className="text-text-secondary">{row.gpu}</DataTableCell>
            <DataTableCell>
              <Badge tone={row.statusBadge.tone}>{row.statusBadge.label}</Badge>
            </DataTableCell>
            <DataTableCell mono align="right" className="text-text-secondary">
              {row.waitLabel}
            </DataTableCell>
            <DataTableCell mono align="right" className="text-text-primary">
              {row.measuredCuLabel}
            </DataTableCell>
            <DataTableCell mono align="right" className="text-text-tertiary">
              {row.createdAtLabel}
            </DataTableCell>
          </DataTableRow>
        ))}
      </DataTableBody>
    </DataTable>
  )
}
