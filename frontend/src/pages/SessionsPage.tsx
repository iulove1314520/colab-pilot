import * as React from 'react'
import { Link } from 'react-router'
import { SessionDetailPanel } from '@/components/sessions/SessionDetailPanel'
import { SessionListPanel } from '@/components/sessions/SessionListPanel'
import { PageHeader } from '@/components/shared/PageHeader'
import { StopSessionConfirmDialog } from '@/components/shared/StopSessionConfirmDialog'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import {
  EmptyState,
  ErrorState,
  PageLoadingSkeleton,
  StaleDataBanner,
} from '@/components/ui/StateViews'
import {
  useHealth,
  useSessionLifecycleActions,
  useSessionLogs,
  useSessionMetrics,
  useSessions,
} from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import { useDraftStore } from '@/stores/draftStore'

export function SessionsPage() {
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)

  const { data: health } = useHealth()

  const {
    data: sessionsPage,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useSessions()

  const sessions = React.useMemo(() => sessionsPage?.items ?? [], [sessionsPage])

  const activeSession = React.useMemo(() => {
    if (sessions.length === 0) return null
    return sessions.find((s) => s.id === selectedId) ?? sessions[0]
  }, [sessions, selectedId])

  // Poll GET /api/v1/sessions/{id}/metrics every 15s while visible (no WS event for sidecar files)
  const metricsQuery = useSessionMetrics(activeSession?.id)

  const {
    data: logsPage,
    isLoading: logsLoading,
    isError: logsError,
    error: logsErr,
    refetch: refetchLogs,
    isFetching: logsFetching,
  } = useSessionLogs(activeSession?.id)

  const { claimMutation, extendMutation, stopMutation, stopTarget, setStopTarget } =
    useSessionLifecycleActions()

  if (isLoading) return <PageLoadingSkeleton cards={3} />
  if (isError || !sessionsPage) {
    return (
      <ErrorState
        message={formatApiError(error, '无法加载运行实例列表，请稍后重试')}
        onRetry={() => void refetch()}
      />
    )
  }

  if (sessions.length === 0 || !activeSession) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="运行实例"
          status={<Badge tone="neutral">0 个实例</Badge>}
          description="管理托管 GPU 运行时生命周期、实时硬件遥测与日志输出"
        />
        <EmptyState
          title="当前没有运行中的 GPU 实例"
          description="您可以前往 GPU 调度页面申请新实例。"
          action={
            <Button asChild variant="primary">
              <Link to="/scheduler">前往 GPU 调度</Link>
            </Button>
          }
        />
      </div>
    )
  }

  const liveMetrics = metricsQuery.data ?? activeSession.metrics

  return (
    <div className="space-y-4">
      <PageHeader
        title="运行实例"
        status={<Badge tone="active" dot>{sessions.length} 个实例</Badge>}
        description="仅托管实例支持接管、延长与停止；外部及归属未知实例严格只读"
      />
      <StaleDataBanner
        updatedAt={activeSession.metrics.sampled_at}
        onRefresh={() => void refetch()}
        isFetching={isFetching}
      />

      <SessionListPanel
        sessions={sessions}
        activeSessionId={activeSession.id}
        onSelectSession={setSelectedId}
      />

      <SessionDetailPanel
        session={activeSession}
        provider={health?.provider}
        liveMetrics={liveMetrics}
        metricsIsFetching={metricsQuery.isFetching}
        metricsIsError={metricsQuery.isError}
        onRefreshMetrics={() => void metricsQuery.refetch()}
        isClaiming={claimMutation.isPending}
        isExtending={extendMutation.isPending}
        onClaim={(id) => claimMutation.mutate(id)}
        onExtend={(id, minutes) => extendMutation.mutate({ id, minutes })}
        onRequestStop={setStopTarget}
        onSelectForDeploy={(id) => setDeploySelection({ sessionId: id })}
        logs={logsPage?.items}
        logsLoading={logsLoading}
        logsError={logsError}
        logsErr={logsErr}
        logsFetching={logsFetching}
        onRetryLogs={() => void refetchLogs()}
      />

      <StopSessionConfirmDialog
        session={stopTarget}
        loading={stopMutation.isPending}
        onClose={() => setStopTarget(null)}
        onConfirm={(sessionId) => stopMutation.mutate(sessionId)}
      />
    </div>
  )
}
