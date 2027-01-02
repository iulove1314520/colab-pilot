import * as React from 'react'
import { ChevronLeft, ChevronRight, CircleAlert, Download, FileText, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from '@/components/ui/DataTable'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { Tooltip } from '@/components/ui/Tooltip'
import { formatApiError } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import type { HistoryItem } from '@/types/api'
import { type HistoryRowViewModel, mapHistoryRow } from './historyHelpers'

function HistoryTableSkeleton() {
  return (
    <div className="space-y-2.5" role="status" aria-label="正在加载运行历史">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
    </div>
  )
}

function HistoryRowActions({
  row,
  onInspect,
  onReapply,
  buttonClassName,
}: {
  row: HistoryRowViewModel
  onInspect: (item: HistoryItem) => void
  onReapply: (item: HistoryItem) => void
  buttonClassName?: string
}) {
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={buttonClassName}
        onClick={() => onInspect(row.item)}
      >
        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
        日志
      </Button>
      {row.canReapply ? (
        <Button
          variant="ghost"
          size="sm"
          className={buttonClassName}
          onClick={() => onReapply(row.item)}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          重新申请
        </Button>
      ) : null}
    </>
  )
}

function HistoryTableRow({
  row,
  onInspect,
  onReapply,
}: {
  row: HistoryRowViewModel
  onInspect: (item: HistoryItem) => void
  onReapply: (item: HistoryItem) => void
}) {
  return (
    <DataTableRow>
      <DataTableCell mono>
        <div className="font-medium text-text-primary">{row.displayId}</div>
        {row.region ? <div className="text-caption text-text-tertiary">{row.region}</div> : null}
      </DataTableCell>
      <DataTableCell className="whitespace-nowrap text-text-secondary">
        {row.gpuLabel}
      </DataTableCell>
      <DataTableCell className="whitespace-nowrap">
        <Badge tone={row.statusBadge.tone}>{row.statusBadge.label}</Badge>
      </DataTableCell>
      <DataTableCell mono align="right" className="whitespace-nowrap text-text-secondary">
        {row.waitLabel}
      </DataTableCell>
      <DataTableCell mono align="right" className="whitespace-nowrap text-text-secondary">
        {row.uptimeLabel}
      </DataTableCell>
      <DataTableCell mono align="right" className="whitespace-nowrap text-text-primary">
        {row.measuredCuLabel}
      </DataTableCell>
      <DataTableCell mono align="right" className="whitespace-nowrap text-text-tertiary">
        {row.createdAtLabel}
      </DataTableCell>
      <DataTableCell align="right" className="whitespace-nowrap">
        <div className="inline-flex items-center gap-1">
          <HistoryRowActions row={row} onInspect={onInspect} onReapply={onReapply} />
        </div>
      </DataTableCell>
    </DataTableRow>
  )
}

function HistoryMobileCard({
  row,
  onInspect,
  onReapply,
}: {
  row: HistoryRowViewModel
  onInspect: (item: HistoryItem) => void
  onReapply: (item: HistoryItem) => void
}) {
  return (
    <article className="space-y-3 rounded-lg border border-border-subtle bg-bg-inset/70 p-3.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Tooltip content={row.displayId}>
            <div tabIndex={0} className="mono-num truncate font-medium text-text-primary">
              {row.displayId}
            </div>
          </Tooltip>
          {row.region ? (
            <div className="mono-num mt-0.5 truncate text-caption text-text-tertiary">
              {row.region}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone="neutral" className="mono-num">
            {row.gpuLabel}
          </Badge>
          <Badge tone={row.statusBadge.tone}>{row.statusBadge.label}</Badge>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-caption text-text-tertiary">等待时长</span>
          <span className="mono-num truncate text-text-secondary">{row.waitLabel}</span>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-caption text-text-tertiary">运行时长</span>
          <span className="mono-num truncate text-text-secondary">{row.uptimeLabel}</span>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-caption text-text-tertiary">实测消费</span>
          <span className="mono-num truncate text-text-primary">{row.measuredCuLabel}</span>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-caption text-text-tertiary">时间</span>
          <span className="mono-num truncate text-text-tertiary">{row.createdAtLabel}</span>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-2.5">
        <HistoryRowActions
          row={row}
          onInspect={onInspect}
          onReapply={onReapply}
          buttonClassName="min-h-[36px]"
        />
      </div>
    </article>
  )
}

export interface HistoryResultsPanelProps {
  hasData: boolean
  isLoading: boolean
  isError: boolean
  error: unknown
  isFetching: boolean
  isRefreshing: boolean
  isDateRangeInvalid: boolean
  canExportCsv: boolean
  items: HistoryItem[]
  total: number
  page: number
  totalPages: number
  hasActiveFilters: boolean
  onExportCsv: () => void
  onResetFilters: () => void
  onGoToScheduler: () => void
  onRetry: () => void
  onInspect: (item: HistoryItem) => void
  onReapply: (item: HistoryItem) => void
  onPrevPage: () => void
  onNextPage: () => void
}

export function HistoryResultsPanel({
  hasData,
  isLoading,
  isError,
  error,
  isFetching,
  isRefreshing,
  isDateRangeInvalid,
  canExportCsv,
  items,
  total,
  page,
  totalPages,
  hasActiveFilters,
  onExportCsv,
  onResetFilters,
  onGoToScheduler,
  onRetry,
  onInspect,
  onReapply,
  onPrevPage,
  onNextPage,
}: HistoryResultsPanelProps) {
  const rows = React.useMemo(() => items.map((item, idx) => mapHistoryRow(item, idx)), [items])

  return (
    <Panel>
      <PanelHeader
        title={hasData && !isDateRangeInvalid ? `运行历史 (${total})` : '运行历史'}
        description="按最新时间倒序分页展示"
        action={
          <div className="flex items-center gap-2">
            {isRefreshing ? (
              <span
                role="status"
                aria-live="polite"
                className="text-caption text-text-tertiary"
              >
                更新中…
              </span>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              disabled={!canExportCsv}
              title="仅导出当前页显示的记录（每页最多 10 条）"
              onClick={onExportCsv}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              导出当前页 CSV
            </Button>
          </div>
        }
      />

      {isDateRangeInvalid ? (
        <PanelBody>
          <EmptyState
            icon={<CircleAlert className="h-4 w-4 text-status-danger" aria-hidden="true" />}
            title="日期范围无效"
            description="起始日期不能晚于结束日期，请调整日期区间或重置筛选条件。"
            action={
              <Button variant="secondary" size="sm" onClick={onResetFilters}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                重置筛选
              </Button>
            }
          />
        </PanelBody>
      ) : isLoading ? (
        <PanelBody>
          <HistoryTableSkeleton />
        </PanelBody>
      ) : isError ? (
        <PanelBody>
          <InlineErrorBanner
            title="运行历史加载失败"
            message={formatApiError(error)}
            onRetry={onRetry}
            isRetrying={isFetching}
          />
        </PanelBody>
      ) : rows.length === 0 ? (
        <PanelBody>
          {hasActiveFilters ? (
            <EmptyState
              title="没有匹配的历史记录"
              description="尝试调整 GPU、状态或日期区间筛选条件。"
              action={
                <Button variant="secondary" size="sm" onClick={onResetFilters}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  重置筛选
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="暂无调度历史"
              description="完成 GPU 调度申请后，任务与实例运行记录将显示在这里。"
              action={
                <Button variant="primary" size="sm" onClick={onGoToScheduler}>
                  前往 GPU 调度
                </Button>
              }
            />
          )}
        </PanelBody>
      ) : (
        <>
          <DataTable
            wrapperClassName={cn('hidden transition-opacity md:block', isRefreshing && 'opacity-65')}
          >
            <DataTableHeader>
              <tr>
                <DataTableHead className="whitespace-nowrap">任务 / 实例</DataTableHead>
                <DataTableHead className="whitespace-nowrap">GPU</DataTableHead>
                <DataTableHead className="whitespace-nowrap">状态</DataTableHead>
                <DataTableHead align="right" className="whitespace-nowrap">
                  等待时长
                </DataTableHead>
                <DataTableHead align="right" className="whitespace-nowrap">
                  运行时长
                </DataTableHead>
                <DataTableHead align="right" className="whitespace-nowrap">
                  实测消费
                </DataTableHead>
                <DataTableHead align="right" className="whitespace-nowrap">
                  时间
                </DataTableHead>
                <DataTableHead align="right" className="whitespace-nowrap">
                  操作
                </DataTableHead>
              </tr>
            </DataTableHeader>
            <DataTableBody>
              {rows.map((row) => (
                <HistoryTableRow
                  key={row.rowKey}
                  row={row}
                  onInspect={onInspect}
                  onReapply={onReapply}
                />
              ))}
            </DataTableBody>
          </DataTable>

          {/* Mobile Cards */}
          <div
            data-testid="history-mobile-cards"
            className={cn(
              'space-y-3 p-3.5 transition-opacity md:hidden',
              isRefreshing && 'opacity-65',
            )}
          >
            {rows.map((row) => (
              <HistoryMobileCard
                key={row.rowKey}
                row={row}
                onInspect={onInspect}
                onReapply={onReapply}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-4 py-2.5 text-xs text-text-secondary">
            <span className="mono-num">
              第 {page} / {totalPages} 页 · 共 {total} 条
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={onPrevPage}>
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                上一页
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={onNextPage}
              >
                下一页
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </>
      )}
    </Panel>
  )
}
