import * as React from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Download,
  FileText,
  RotateCcw,
} from 'lucide-react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { EMPTY_LOGS } from '@/components/ui/logConstants'
import { LogViewer } from '@/components/ui/LogViewer'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { useHistory, useSessionLogs, useTaskLogs } from '@/hooks'
import { getHistoryStatusBadge, HISTORY_FILTER_STATUSES } from '@/lib/domainLabels'
import {
  formatLocalTimezoneLabel,
  localDateExclusiveEndToIso,
  localDateStartToIso,
} from '@/lib/historyDateRange'
import {
  cn,
  downloadFile,
  formatCu,
  formatDateTime,
  formatDurationSeconds,
  getErrorMessage,
} from '@/lib/utils'
import { useDraftStore } from '@/stores/draftStore'
import type { Gpu, HistoryItem, Log } from '@/types/api'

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

function HistoryLogLoadingSkeleton() {
  return (
    <div
      className="space-y-2 rounded-lg border border-border-subtle bg-bg-inset p-4"
      role="status"
      aria-label="正在加载历史日志"
    >
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-3.5 w-full" />
      <Skeleton className="h-3.5 w-11/12" />
      <Skeleton className="h-3.5 w-4/5" />
      <Skeleton className="h-3.5 w-5/6" />
    </div>
  )
}

function HistoryLogDialogBody({
  isLoading,
  isError,
  error,
  isFetching,
  logs,
  onRetry,
}: {
  isLoading: boolean
  isError: boolean
  error: unknown
  isFetching: boolean
  logs: Log[]
  onRetry: () => void
}) {
  if (isLoading) {
    return <HistoryLogLoadingSkeleton />
  }
  if (isError) {
    return (
      <InlineErrorBanner
        title="历史日志加载失败"
        message={getErrorMessage(error)}
        onRetry={onRetry}
        isRetrying={isFetching}
      />
    )
  }
  return <LogViewer logs={logs} maxHeightClass="max-h-80" />
}

function HistoryTableRow({
  item,
  idx,
  onInspect,
  onReapply,
}: {
  item: HistoryItem
  idx: number
  onInspect: (item: HistoryItem) => void
  onReapply: (item: HistoryItem) => void
}) {
  const gpuVal = item.session?.gpu ?? item.task.current_gpu ?? '--'
  const statusBadge = getHistoryStatusBadge(item.task.status)
  const at = item.task.created_at

  return (
    <tr key={item.session?.id ?? item.task.id ?? `h-${idx}`} className="hover:bg-bg-subtle/40 transition-colors">
      <td className="mono-num px-4 py-2.5">
        <div className="font-medium text-text-primary">{item.session?.id ?? item.task.id}</div>
        {item.session?.region ? (
          <div className="text-[11px] text-text-tertiary">{item.session.region}</div>
        ) : null}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-text-secondary">{gpuVal}</td>
      <td className="whitespace-nowrap px-4 py-2.5">
        <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
      </td>
      <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-secondary">
        {formatDurationSeconds(item.wait_seconds)}
      </td>
      <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-secondary">
        {item.session?.uptime_seconds != null
          ? formatDurationSeconds(item.session.uptime_seconds)
          : '--'}
      </td>
      <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-primary">
        {item.measured_cu !== null ? formatCu(item.measured_cu) : '不可用'}
      </td>
      <td className="mono-num whitespace-nowrap px-4 py-2.5 text-right text-text-tertiary">
        {at ? formatDateTime(at) : '--'}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-right">
        <div className="inline-flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => onInspect(item)}>
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            日志
          </Button>
          {item.task ? (
            <Button variant="ghost" size="sm" onClick={() => onReapply(item)}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              重新申请
            </Button>
          ) : null}
        </div>
      </td>
    </tr>
  )
}

function HistoryMobileCard({
  item,
  onInspect,
  onReapply,
}: {
  item: HistoryItem
  onInspect: (item: HistoryItem) => void
  onReapply: (item: HistoryItem) => void
}) {
  const displayId = item.session?.id ?? item.task.id
  const gpuVal = item.session?.gpu ?? item.task.current_gpu ?? '--'
  const statusBadge = getHistoryStatusBadge(item.task.status)
  const at = item.task.created_at

  return (
    <article className="space-y-3 rounded-lg border border-border-subtle bg-bg-inset/70 p-3.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="mono-num truncate font-medium text-text-primary" title={displayId}>
            {displayId}
          </div>
          {item.session?.region ? (
            <div className="mono-num mt-0.5 truncate text-[11px] text-text-tertiary">
              {item.session.region}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone="neutral" className="mono-num">
            {gpuVal}
          </Badge>
          <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-[11px] text-text-tertiary">等待时长</span>
          <span className="mono-num truncate text-text-secondary">
            {formatDurationSeconds(item.wait_seconds)}
          </span>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-[11px] text-text-tertiary">运行时长</span>
          <span className="mono-num truncate text-text-secondary">
            {item.session?.uptime_seconds != null
              ? formatDurationSeconds(item.session.uptime_seconds)
              : '--'}
          </span>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-[11px] text-text-tertiary">实测消费</span>
          <span className="mono-num truncate text-text-primary">
            {item.measured_cu !== null ? formatCu(item.measured_cu) : '不可用'}
          </span>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0 text-[11px] text-text-tertiary">时间</span>
          <span className="mono-num truncate text-text-tertiary">
            {at ? formatDateTime(at) : '--'}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-2.5">
        <Button
          variant="ghost"
          size="sm"
          className="min-h-[36px]"
          onClick={() => onInspect(item)}
        >
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          日志
        </Button>
        {item.task ? (
          <Button
            variant="ghost"
            size="sm"
            className="min-h-[36px]"
            onClick={() => onReapply(item)}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            重新申请
          </Button>
        ) : null}
      </div>
    </article>
  )
}

function HistoryPanelBody({
  isLoading,
  isError,
  error,
  isFetching,
  isRefreshing,
  items,
  total,
  page,
  totalPages,
  hasActiveFilters,
  onResetFilters,
  onRetry,
  onInspect,
  onReapply,
  onPrevPage,
  onNextPage,
}: {
  isLoading: boolean
  isError: boolean
  error: unknown
  isFetching: boolean
  isRefreshing: boolean
  items: HistoryItem[]
  total: number
  page: number
  totalPages: number
  hasActiveFilters: boolean
  onResetFilters: () => void
  onRetry: () => void
  onInspect: (item: HistoryItem) => void
  onReapply: (item: HistoryItem) => void
  onPrevPage: () => void
  onNextPage: () => void
}) {
  if (isLoading) {
    return (
      <PanelBody>
        <HistoryTableSkeleton />
      </PanelBody>
    )
  }

  if (isError) {
    return (
      <PanelBody>
        <InlineErrorBanner
          title="运行历史加载失败"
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
    )
  }

  return (
    <>
      <div
        className={cn(
          'hidden overflow-x-auto transition-opacity md:block',
          isRefreshing && 'opacity-65',
        )}
      >
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border-subtle bg-bg-subtle/50 text-[11px] text-text-tertiary">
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
            {items.map((item, idx) => (
              <HistoryTableRow
                key={item.session?.id ?? item.task.id ?? `h-${idx}`}
                item={item}
                idx={idx}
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
        {items.map((item, idx) => (
          <HistoryMobileCard
            key={item.session?.id ?? item.task.id ?? `h-${idx}`}
            item={item}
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
          <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={onNextPage}>
            下一页
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </>
  )
}

function exportHistoryCsv(items: HistoryItem[]) {
  const headers = ['Task ID', 'Session ID', 'GPU', 'Status', 'Wait(s)', 'Uptime(s)', 'Measured CU']
  const rows = items.map((item) => [
    item.task?.id ?? '',
    item.session?.id ?? '',
    item.session?.gpu ?? item.task?.current_gpu ?? '',
    item.task?.status ?? item.session?.status ?? '',
    item.wait_seconds !== null ? String(item.wait_seconds) : '',
    item.session?.uptime_seconds != null ? String(item.session.uptime_seconds) : '',
    item.measured_cu !== null ? String(item.measured_cu) : '',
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

function buildHistoryQueryParams({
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
  status: string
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

function HistoryFilterBar({
  gpu,
  status,
  dateFrom,
  dateTo,
  isDateRangeInvalid,
  hasActiveFilters,
  onGpuChange,
  onStatusChange,
  onDateFromChange,
  onDateToChange,
  onReset,
}: {
  gpu: Gpu | 'ALL'
  status: string
  dateFrom: string
  dateTo: string
  isDateRangeInvalid: boolean
  hasActiveFilters: boolean
  onGpuChange: (value: Gpu | 'ALL') => void
  onStatusChange: (value: string) => void
  onDateFromChange: (value: string) => void
  onDateToChange: (value: string) => void
  onReset: () => void
}) {
  const gpuId = React.useId()
  const statusId = React.useId()
  const dateFromId = React.useId()
  const dateToId = React.useId()
  const dateErrorId = React.useId()
  const timezoneLabel = React.useMemo(() => formatLocalTimezoneLabel(), [])
  const dateInputErrorClass = isDateRangeInvalid
    ? 'border-status-danger focus:border-status-danger'
    : undefined

  return (
    <Panel>
      <PanelBody className="space-y-2.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:flex lg:items-end lg:gap-3">
            <div className="lg:w-36">
              <Label htmlFor={gpuId}>GPU</Label>
              <SelectField
                id={gpuId}
                aria-label="按 GPU 筛选"
                value={gpu}
                onChange={(e) => onGpuChange(e.target.value as Gpu | 'ALL')}
              >
                <option value="ALL">全部 GPU</option>
                <option value="T4">NVIDIA T4</option>
                <option value="L4">NVIDIA L4</option>
                <option value="G4">NVIDIA G4</option>
                <option value="A100">NVIDIA A100</option>
                <option value="H100">NVIDIA H100</option>
              </SelectField>
            </div>
            <div className="lg:w-36">
              <Label htmlFor={statusId}>状态</Label>
              <SelectField
                id={statusId}
                aria-label="按状态筛选"
                value={status}
                onChange={(e) => onStatusChange(e.target.value)}
              >
                <option value="ALL">全部状态</option>
                {HISTORY_FILTER_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {getHistoryStatusBadge(st).label}
                  </option>
                ))}
              </SelectField>
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-end">
              <div className="min-w-0">
                <Label htmlFor={dateFromId}>起始日期</Label>
                <Input
                  id={dateFromId}
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  aria-invalid={isDateRangeInvalid || undefined}
                  aria-describedby={isDateRangeInvalid ? dateErrorId : undefined}
                  className={cn(dateInputErrorClass)}
                  onChange={(e) => onDateFromChange(e.target.value)}
                />
              </div>
              <span
                aria-hidden="true"
                className="flex h-5 items-center justify-center px-0.5 text-xs text-text-tertiary sm:h-8"
              >
                至
              </span>
              <div className="min-w-0">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <Label htmlFor={dateToId} className="mb-0">
                    结束日期
                  </Label>
                  <span className="whitespace-nowrap text-[11px] text-text-tertiary">
                    {timezoneLabel}
                  </span>
                </div>
                <Input
                  id={dateToId}
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  aria-invalid={isDateRangeInvalid || undefined}
                  aria-describedby={isDateRangeInvalid ? dateErrorId : undefined}
                  className={cn(dateInputErrorClass)}
                  onChange={(e) => onDateToChange(e.target.value)}
                />
              </div>
            </div>
          </div>

          {hasActiveFilters ? (
            <div className="flex items-end">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={onReset}
                className="w-full sm:w-auto"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                重置筛选
              </Button>
            </div>
          ) : null}
        </div>

        {isDateRangeInvalid ? (
          <p
            id={dateErrorId}
            role="alert"
            className="flex items-center gap-1.5 text-xs text-status-danger"
          >
            <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>起始日期不能晚于结束日期</span>
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  )
}

function HistoryLogDialog({
  inspectItem,
  onClose,
}: {
  inspectItem: HistoryItem | null
  onClose: () => void
}) {
  const inspectTaskId = inspectItem?.task?.id
  const inspectSessionId = inspectItem?.session?.id

  const sessionLogsQuery = useSessionLogs(inspectSessionId, {
    enabled: Boolean(inspectSessionId),
    refetchInterval: false,
  })
  const taskLogsQuery = useTaskLogs(inspectTaskId, {
    enabled: !inspectSessionId && Boolean(inspectTaskId),
    refetchInterval: false,
  })
  const activeLogsQuery = inspectSessionId ? sessionLogsQuery : taskLogsQuery
  const logsPage = activeLogsQuery.data

  return (
    <Dialog
      open={Boolean(inspectItem)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="max-w-2xl"
        title={`历史日志 · ${inspectSessionId ?? inspectTaskId ?? ''}`}
      >
        <HistoryLogDialogBody
          isLoading={activeLogsQuery.isLoading}
          isError={activeLogsQuery.isError}
          error={activeLogsQuery.error}
          isFetching={activeLogsQuery.isFetching}
          logs={logsPage?.items ?? EMPTY_LOGS}
          onRetry={() => void activeLogsQuery.refetch()}
        />
      </DialogContent>
    </Dialog>
  )
}

export function HistoryPage() {
  const navigate = useNavigate()
  const setSchedulerDraft = useDraftStore((s) => s.setSchedulerDraft)

  const [gpu, setGpu] = React.useState<Gpu | 'ALL'>('ALL')
  const [status, setStatus] = React.useState<string>('ALL')
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [page, setPage] = React.useState(1)
  const pageSize = 10

  const [inspectItem, setInspectItem] = React.useState<HistoryItem | null>(null)

  const isDateRangeInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo)
  const hasActiveFilters = gpu !== 'ALL' || status !== 'ALL' || dateFrom !== '' || dateTo !== ''

  const queryParams = buildHistoryQueryParams({
    page,
    pageSize,
    gpu,
    status,
    dateFrom,
    dateTo,
  })

  const { data, isLoading, isError, error, isFetching, isPlaceholderData, refetch } = useHistory(
    queryParams,
    { enabled: !isDateRangeInvalid },
  )

  const handleResetFilters = () => {
    setGpu('ALL')
    setStatus('ALL')
    setDateFrom('')
    setDateTo('')
    setPage(1)
  }

  const handleExportCsv = () => {
    if (!data || data.items.length === 0) return
    exportHistoryCsv(data.items)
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
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize))
  const canExportCsv = Boolean(
    data && data.items.length > 0 && !isPlaceholderData && !isDateRangeInvalid,
  )

  return (
    <div className="space-y-4">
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

      <Panel>
        <PanelHeader
          title={data ? `运行历史 (${data.total})` : '运行历史'}
          description="按最新时间倒序分页展示"
          action={
            <div className="flex items-center gap-2">
              {isRefreshing ? (
                <span
                  role="status"
                  aria-live="polite"
                  className="text-[11px] text-text-tertiary"
                >
                  更新中…
                </span>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                disabled={!canExportCsv}
                onClick={handleExportCsv}
              >
                <Download className="h-3.5 w-3.5" />
                导出 CSV
              </Button>
            </div>
          }
        />

        <HistoryPanelBody
          isLoading={isLoading}
          isError={isError}
          error={error}
          isFetching={isFetching}
          isRefreshing={isRefreshing}
          items={data?.items ?? []}
          total={data?.total ?? 0}
          page={page}
          totalPages={totalPages}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={handleResetFilters}
          onRetry={() => void refetch()}
          onInspect={setInspectItem}
          onReapply={handleReapply}
          onPrevPage={() => setPage((p) => Math.max(1, p - 1))}
          onNextPage={() => setPage((p) => Math.min(totalPages, p + 1))}
        />
      </Panel>

      <HistoryLogDialog inspectItem={inspectItem} onClose={() => setInspectItem(null)} />
    </div>
  )
}
