import * as React from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { HistoryFilterBar } from '@/components/history/HistoryFilterBar'
import { buildHistoryQueryParams, exportHistoryCsv } from '@/components/history/historyHelpers'
import { HistoryLogDialog } from '@/components/history/HistoryLogDialog'
import { HistoryResultsPanel } from '@/components/history/HistoryResultsPanel'
import { PageHeader } from '@/components/shared/PageHeader'
import { ErrorState, PageLoadingSkeleton, StaleDataBanner } from '@/components/ui/StateViews'
import { useHistory } from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import { useDraftStore } from '@/stores/draftStore'
import type { Gpu, HistoryItem, TaskState } from '@/types/api'

const PAGE_SIZE = 10

function canExportHistoryPage(
  itemCount: number,
  isLoading: boolean,
  isPlaceholderData: boolean,
  isDateRangeInvalid: boolean,
): boolean {
  return itemCount > 0 && !isLoading && !isPlaceholderData && !isDateRangeInvalid
}

export function HistoryPage() {
  const navigate = useNavigate()
  const setSchedulerDraft = useDraftStore((s) => s.setSchedulerDraft)

  const [gpu, setGpu] = React.useState<Gpu | 'ALL'>('ALL')
  const [status, setStatus] = React.useState<TaskState | 'ALL'>('ALL')
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [page, setPage] = React.useState(1)

  const [inspectItem, setInspectItem] = React.useState<HistoryItem | null>(null)

  const isDateRangeInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo)
  const hasActiveFilters = [
    gpu !== 'ALL',
    status !== 'ALL',
    dateFrom !== '',
    dateTo !== '',
  ].some(Boolean)

  const queryParams = buildHistoryQueryParams({
    page,
    pageSize: PAGE_SIZE,
    gpu,
    status,
    dateFrom,
    dateTo,
  })

  const {
    data,
    dataUpdatedAt,
    isLoading,
    isError,
    error,
    isFetching,
    isPlaceholderData,
    refetch,
  } = useHistory(queryParams, { enabled: !isDateRangeInvalid })

  const handleResetFilters = () => {
    setGpu('ALL')
    setStatus('ALL')
    setDateFrom('')
    setDateTo('')
    setPage(1)
  }

  const items = data?.items ?? []
  const total = data?.total ?? 0

  const handleExportCsv = () => {
    if (items.length === 0) return
    exportHistoryCsv(items)
  }

  const handleReapply = (item: HistoryItem) => {
    if (!item.task) {
      toast.info('该记录无关联调度策略，无法复现')
      return
    }
    setSchedulerDraft({
      mode: item.task.policy.priority.length > 1 ? 'priority' : 'single',
      accountId: item.task.account_id,
      templateId: item.task.template_id,
      policy: item.task.policy,
    })
    toast.success(`已载入任务 ${item.task.id} 的调度策略`)
    navigate('/scheduler')
  }

  const isRefreshing = isFetching && !isLoading
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const canExportCsv = canExportHistoryPage(
    items.length,
    isLoading,
    isPlaceholderData,
    isDateRangeInvalid,
  )
  const historyUpdatedAt = dataUpdatedAt > 0 ? new Date(dataUpdatedAt).toISOString() : null

  return (
    <div className="space-y-4">
      <PageHeader
        title="历史记录"
        description="按 GPU、状态与日期检索历史调度任务与实例运行记录"
      />

      <StaleDataBanner
        updatedAt={historyUpdatedAt}
        onRefresh={() => void refetch()}
        isFetching={isFetching}
      />

      <HistoryFilterBar
        gpu={gpu}
        status={status}
        dateFrom={dateFrom}
        dateTo={dateTo}
        isDateRangeInvalid={isDateRangeInvalid}
        hasActiveFilters={hasActiveFilters}
        onGpuChange={(value) => {
          setGpu(value)
          setPage(1)
        }}
        onStatusChange={(value) => {
          setStatus(value)
          setPage(1)
        }}
        onDateFromChange={(value) => {
          setDateFrom(value)
          setPage(1)
        }}
        onDateToChange={(value) => {
          setDateTo(value)
          setPage(1)
        }}
        onReset={handleResetFilters}
      />

      {isLoading && !data ? (
        <PageLoadingSkeleton cards={0} label="正在加载运行历史" />
      ) : isError && !data ? (
        <ErrorState
          title="运行历史加载失败"
          message={formatApiError(error)}
          onRetry={() => void refetch()}
        />
      ) : (
        <HistoryResultsPanel
          hasData={Boolean(data)}
          isLoading={isLoading}
          isError={isError}
          error={error}
          isFetching={isFetching}
          isRefreshing={isRefreshing}
          isDateRangeInvalid={isDateRangeInvalid}
          canExportCsv={canExportCsv}
          items={items}
          total={total}
          page={page}
          totalPages={totalPages}
          hasActiveFilters={hasActiveFilters}
          onExportCsv={handleExportCsv}
          onResetFilters={handleResetFilters}
          onGoToScheduler={() => navigate('/scheduler')}
          onRetry={() => void refetch()}
          onInspect={setInspectItem}
          onReapply={handleReapply}
          onPrevPage={() => setPage((p) => Math.max(1, p - 1))}
          onNextPage={() => setPage((p) => Math.min(totalPages, p + 1))}
        />
      )}

      <HistoryLogDialog inspectItem={inspectItem} onClose={() => setInspectItem(null)} />
    </div>
  )
}
