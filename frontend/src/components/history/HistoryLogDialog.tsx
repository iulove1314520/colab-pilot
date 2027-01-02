import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { EMPTY_LOGS } from '@/components/ui/logConstants'
import { LogViewer } from '@/components/ui/LogViewer'
import { Skeleton } from '@/components/ui/Skeleton'
import { InlineErrorBanner } from '@/components/ui/StateViews'
import { useSessionLogs, useTaskLogs } from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import type { HistoryItem, Log } from '@/types/api'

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
        message={formatApiError(error)}
        onRetry={onRetry}
        isRetrying={isFetching}
      />
    )
  }
  return <LogViewer logs={logs} maxHeightClass="max-h-80" />
}

export function HistoryLogDialog({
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
