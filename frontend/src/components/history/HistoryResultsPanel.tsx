import * as React from 'react'
import { ChevronLeft, ChevronRight, Download, FileText, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { cn, getErrorMessage } from '@/lib/utils'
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
    <tr className="hover:bg-bg-subtle/40 transition-colors">
      <td className="mono-num px-4 py-2.5">
        <div className="font-medium text-text-primary">{row.displayId}</div>
        {row.region ? <div className="text-caption text-text-tertiary">{row.region}</div> : null}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-text-secondary">{row.gpuLabel}</td>
      <td className="whitespace-nowrap px-4 py-2.5">
        <Badge tone={row.statusBadge.tone}>{row.statusBadge.label}</Badge>
      </td>
      <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-secondary">
        {row.waitLabel}
      </td>
      <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-secondary">
        {row.uptimeLabel}
      </td>
      <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-primary">
        {row.measuredCuLabel}
      </td>
      <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-tertiary">
        {row.createdAtLabel}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-right">
        <div className="inline-flex items-center gap-1">
          <HistoryRowActions row={row} onInspect={onInspect} onReapply={onReapply} />
        </div>
      </td>
    </tr>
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
          <div className="mono-num truncate font-medium text-text-primary" title={row.displayId}>
            {row.displayId}
          </div>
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
  canExportCsv: boolean
  items: HistoryItem[]
  total: number
  page: number
  totalPages: number
  hasActiveFilters: boolean
  onExportCsv: () => void
  onResetFilters: () => void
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
  canExportCsv,
  items,
  total,
  page,
  totalPages,
  hasActiveFilters,
  onExportCsv,
  onResetFilters,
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
        title={hasData ? `运行历史 (${total})` : '运行历史'}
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
              onClick={onExportCsv}
            >
              <Download className="h-3.5 w-3.5" />
              导出 CSV
            </Button>
          </div>
        }
      />

      {isLoading ? (
        <PanelBody>
          <HistoryTableSkeleton />
        </PanelBody>
      ) : isError ? (
        <PanelBody>
          <InlineErrorBanner
            title="运行历史加载失败"
            message={getErrorMessage(error)}
            onRetry={onRetry}
            isRetrying={isFetching}
          />
        </PanelBody>
      ) : rows.length === 0 ? (
        <PanelBody>
          <EmptyState
            title="没有匹配的历史记录"
            description="尝试调整 GPU、状态或日期区间筛选条件。"
            action={
              hasActiveFilters ? (
                <Button variant="secondary" size="sm" onClick={onResetFilters}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  重置筛选
                </Button>
              ) : undefined
            }
          />
        </PanelBody>
      ) : (
        <>
          <div
            className={cn(
              'hidden overflow-x-auto transition-opacity md:block',
              isRefreshing && 'opacity-65',
            )}
          >
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border-subtle bg-bg-subtle/50 text-caption text-text-tertiary">
                <tr>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">任务 / 实例</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">GPU</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">状态</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">等待时长</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">运行时长</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">实测消费</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">时间</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {rows.map((row) => (
                  <HistoryTableRow
                    key={row.rowKey}
                    row={row}
                    onInspect={onInspect}
                    onReapply={onReapply}
                  />
                ))}
              </tbody>
            </table>
          </div>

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
