import * as React from 'react'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from '@/components/ui/DataTable'
import { ProgressBar } from '@/components/ui/Progress'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { formatApiError } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import type { Bucket } from '@/types/api'
import { type GpuBreakdownRowViewModel, mapGpuBreakdownRow } from './gpuBreakdownViewModel'

function GpuBreakdownTableSkeleton() {
  return (
    <div className="space-y-2.5" role="status" aria-label="正在加载 GPU 型号统计">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  )
}

function GpuBreakdownDesktopTable({
  rows,
  isRefreshing,
}: {
  rows: GpuBreakdownRowViewModel[]
  isRefreshing: boolean
}) {
  return (
    <DataTable
      wrapperClassName={cn('hidden transition-opacity md:block', isRefreshing && 'opacity-65')}
    >
      <DataTableHeader>
        <tr>
          <DataTableHead className="whitespace-nowrap">GPU</DataTableHead>
          <DataTableHead className="whitespace-nowrap">消费占比</DataTableHead>
          <DataTableHead align="right" className="whitespace-nowrap">
            实测消费
          </DataTableHead>
          <DataTableHead align="right" className="whitespace-nowrap">
            申请成功率
          </DataTableHead>
          <DataTableHead align="right" className="whitespace-nowrap">
            平均等待
          </DataTableHead>
          <DataTableHead align="right" className="whitespace-nowrap">
            运行时长
          </DataTableHead>
          <DataTableHead align="right" className="whitespace-nowrap">
            样本数
          </DataTableHead>
        </tr>
      </DataTableHeader>
      <DataTableBody>
        {rows.map((row) => (
          <DataTableRow key={row.key}>
            <DataTableCell className="whitespace-nowrap font-medium text-text-primary">
              {row.gpuLabel}
            </DataTableCell>
            <DataTableCell className="w-44 whitespace-nowrap">
              {row.share !== null ? (
                <div className="flex items-center gap-2">
                  <ProgressBar value={row.share} className="w-24" />
                  <span className="mono-num text-text-secondary">{row.shareLabel}</span>
                </div>
              ) : (
                <span className="text-text-tertiary">{row.shareLabel}</span>
              )}
            </DataTableCell>
            <DataTableCell mono align="right" className="whitespace-nowrap text-text-primary">
              {row.measuredCuLabel}
            </DataTableCell>
            <DataTableCell mono align="right" className="whitespace-nowrap text-accent-text">
              {row.successRateLabel}
            </DataTableCell>
            <DataTableCell mono align="right" className="whitespace-nowrap text-text-secondary">
              {row.averageWaitLabel}
            </DataTableCell>
            <DataTableCell mono align="right" className="whitespace-nowrap text-text-secondary">
              {row.runtimeLabel}
            </DataTableCell>
            <DataTableCell mono align="right" className="whitespace-nowrap text-text-tertiary">
              {row.requests}
            </DataTableCell>
          </DataTableRow>
        ))}
      </DataTableBody>
    </DataTable>
  )
}

function GpuBreakdownMobileCards({
  rows,
  isRefreshing,
}: {
  rows: GpuBreakdownRowViewModel[]
  isRefreshing: boolean
}) {
  return (
    <div
      data-testid="analytics-gpu-mobile-cards"
      className={cn('space-y-3 p-3.5 transition-opacity md:hidden', isRefreshing && 'opacity-65')}
    >
      {rows.map((row) => (
        <article
          key={row.key}
          className="space-y-3 rounded-lg border border-border-subtle bg-bg-inset/70 p-3.5 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate font-medium text-text-primary">{row.gpuLabel}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="text-caption text-text-tertiary">申请成功率</span>
              <span className="mono-num font-medium text-accent-text">{row.successRateLabel}</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption text-text-tertiary">消费占比</span>
              <span
                className={
                  row.share !== null ? 'mono-num text-text-secondary' : 'text-text-tertiary'
                }
              >
                {row.shareLabel}
              </span>
            </div>
            {row.share !== null ? <ProgressBar value={row.share} /> : null}
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border-subtle pt-2.5 text-xs">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="shrink-0 text-caption text-text-tertiary">实测消费</span>
              <span className="mono-num truncate text-text-primary">{row.measuredCuLabel}</span>
            </div>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="shrink-0 text-caption text-text-tertiary">平均等待</span>
              <span className="mono-num truncate text-text-secondary">{row.averageWaitLabel}</span>
            </div>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="shrink-0 text-caption text-text-tertiary">运行时长</span>
              <span className="mono-num truncate text-text-secondary">{row.runtimeLabel}</span>
            </div>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="shrink-0 text-caption text-text-tertiary">样本数</span>
              <span className="mono-num truncate text-text-tertiary">{row.requests}</span>
            </div>
          </div>
        </article>
      ))}
    </div>
  )
}

export interface GpuBreakdownPanelProps {
  gpuBuckets: Bucket[]
  totalMeasuredCu: number | null
  isLoading: boolean
  isError: boolean
  error: unknown
  isFetching: boolean
  isRefreshing: boolean
  onRetry: () => void
}

export function GpuBreakdownPanel({
  gpuBuckets,
  totalMeasuredCu,
  isLoading,
  isError,
  error,
  isFetching,
  isRefreshing,
  onRetry,
}: GpuBreakdownPanelProps) {
  const rows = React.useMemo(
    () => gpuBuckets.map((bucket) => mapGpuBreakdownRow(bucket, totalMeasuredCu)),
    [gpuBuckets, totalMeasuredCu],
  )

  return (
    <Panel>
      <PanelHeader
        title="各 GPU 型号消费占比与调度表现"
        description="按 GPU 型号汇总 · 未知消费标注为「不可用」"
      />
      {isLoading ? (
        <PanelBody>
          <GpuBreakdownTableSkeleton />
        </PanelBody>
      ) : isError ? (
        <PanelBody>
          <InlineErrorBanner
            title="GPU 型号统计加载失败"
            message={formatApiError(error)}
            onRetry={onRetry}
            isRetrying={isFetching}
          />
        </PanelBody>
      ) : rows.length === 0 ? (
        <PanelBody>
          <EmptyState
            title="暂无 GPU 型号统计"
            description="产生 GPU 调度或实例运行记录后，此处将展示各型号消费占比与调度表现。"
          />
        </PanelBody>
      ) : (
        <>
          <GpuBreakdownDesktopTable rows={rows} isRefreshing={isRefreshing} />
          <GpuBreakdownMobileCards rows={rows} isRefreshing={isRefreshing} />
        </>
      )}
    </Panel>
  )
}
