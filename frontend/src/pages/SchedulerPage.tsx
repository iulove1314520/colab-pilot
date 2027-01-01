import * as React from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { ActiveTaskPanel } from '@/components/scheduler/ActiveTaskPanel'
import { DailyAutoScheduleView } from '@/components/scheduler/DailyAutoScheduleView'
import type { DailySchedulePrefill } from '@/components/scheduler/dailyScheduleUtils'
import { FinishedTaskBanner } from '@/components/scheduler/FinishedTaskBanner'
import { FinishedTaskDiagnosticsDrawer } from '@/components/scheduler/FinishedTaskDiagnosticsDrawer'
import { GpuHardwareSelector } from '@/components/scheduler/GpuHardwareSelector'
import { GpuPriorityQueuePanel } from '@/components/scheduler/GpuPriorityQueuePanel'
import { SchedulerPolicyPanel } from '@/components/scheduler/SchedulerPolicyPanel'
import { useSchedulerWorkflow } from '@/components/scheduler/useSchedulerWorkflow'
import { ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'
import { cn } from '@/lib/utils'

type SchedulerModeTab = 'immediate' | 'daily'

interface SchedulerLocationState {
  dailySchedulePrefill?: DailySchedulePrefill
}

function SchedulerModeSwitcher({
  activeTab,
  onChange,
}: {
  activeTab: SchedulerModeTab
  onChange: (tab: SchedulerModeTab) => void
}) {
  return (
    <div
      role="tablist"
      aria-label="调度模式切换"
      className="inline-flex items-center rounded-lg border border-border-subtle bg-bg-surface p-1"
    >
      <button
        type="button"
        role="tab"
        id="scheduler-tab-immediate"
        aria-selected={activeTab === 'immediate'}
        aria-controls="scheduler-panel-immediate"
        onClick={() => onChange('immediate')}
        className={cn(
          'cursor-pointer rounded-md px-4 py-1.5 text-xs font-medium transition-colors sm:text-sm',
          activeTab === 'immediate'
            ? 'bg-accent text-white shadow-xs'
            : 'text-text-secondary hover:text-text-primary',
        )}
      >
        立即申请任务
      </button>
      <button
        type="button"
        role="tab"
        id="scheduler-tab-daily"
        aria-selected={activeTab === 'daily'}
        aria-controls="scheduler-panel-daily"
        onClick={() => onChange('daily')}
        className={cn(
          'cursor-pointer rounded-md px-4 py-1.5 text-xs font-medium transition-colors sm:text-sm',
          activeTab === 'daily'
            ? 'bg-accent text-white shadow-xs'
            : 'text-text-secondary hover:text-text-primary',
        )}
      >
        每日自动定时
      </button>
    </div>
  )
}

function ImmediateTaskWorkspace({
  workflow,
}: {
  workflow: ReturnType<typeof useSchedulerWorkflow>
}) {
  const [diagnosticsDrawerOpen, setDiagnosticsDrawerOpen] = React.useState(false)
  const [dismissedTaskId, setDismissedTaskId] = React.useState<string | null>(null)

  const {
    draft,
    lastSubmitted,
    accounts,
    activeAccountId,
    gpusPage,
    gpusLoading,
    gpusError,
    refetchGpus,
    hardwareList,
    statsByGpu,
    hwByGpu,
    deployableTemplates,
    draftTemplateCount,
    templateIssue,
    activeTask,
    isTaskInFlight,
    preflightResult,
    updateDraft,
    updatePolicy,
    handleModeChange,
    handleToggleGpu,
    handleMovePriority,
    handleReorderPriority,
    handleUpdateCandidateMinVram,
    handleRestoreLastSubmitted,
    preflightMutation,
    startMutation,
    pauseMutation,
    resumeMutation,
    cancelMutation,
    adjustWaitMutation,
    adjustWaitError,
    clearAdjustWaitError,
  } = workflow

  if (gpusLoading) return <PageLoadingSkeleton cards={5} />
  if (gpusError || !gpusPage) return <ErrorState onRetry={() => void refetchGpus()} />

  const finishedTask = activeTask && !isTaskInFlight ? activeTask : null

  return (
    <div
      role="tabpanel"
      id="scheduler-panel-immediate"
      aria-labelledby="scheduler-tab-immediate"
      className="space-y-4"
    >
      {/* Live Scheduler Task Panel (only inline while task is in flight) */}
      {activeTask && isTaskInFlight ? (
        <ActiveTaskPanel
          key={activeTask.id}
          task={activeTask}
          isTaskInFlight={isTaskInFlight}
          isPausing={pauseMutation.isPending}
          isResuming={resumeMutation.isPending}
          isCancelling={cancelMutation.isPending}
          isAdjustingWait={adjustWaitMutation.isPending}
          adjustWaitError={adjustWaitError}
          onClearAdjustWaitError={clearAdjustWaitError}
          onPause={(id) => pauseMutation.mutate(id)}
          onResume={(id) => resumeMutation.mutate(id)}
          onCancel={(id, onSuccess) => cancelMutation.mutate(id, { onSuccess })}
          onAdjustWait={(id, value, timezone, onSuccess) =>
            adjustWaitMutation.mutate(
              { id, body: timezone ? { value, timezone } : { value } },
              { onSuccess },
            )
          }
        />
      ) : null}

      {/* Compact Finished Task Summary Banner + On-Demand Diagnostics Drawer */}
      {finishedTask ? (
        <>
          {dismissedTaskId !== finishedTask.id ? (
            <FinishedTaskBanner
              task={finishedTask}
              onOpenDiagnostics={() => setDiagnosticsDrawerOpen(true)}
              onDismiss={() => setDismissedTaskId(finishedTask.id)}
            />
          ) : null}
          <FinishedTaskDiagnosticsDrawer
            key={finishedTask.id}
            task={finishedTask}
            open={diagnosticsDrawerOpen}
            onOpenChange={setDiagnosticsDrawerOpen}
          />
        </>
      ) : null}

      {/* Main Workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-7">
          <GpuHardwareSelector
            mode={draft.mode}
            priority={draft.policy.priority}
            hardwareList={hardwareList}
            statsByGpu={statsByGpu}
            onModeChange={handleModeChange}
            onToggleGpu={handleToggleGpu}
          />

          {/* Priority Queue with Drag & Drop + per-candidate min VRAM (GB) */}
          {draft.mode === 'priority' ? (
            <GpuPriorityQueuePanel
              priority={draft.policy.priority}
              hwByGpu={hwByGpu}
              onMovePriority={handleMovePriority}
              onReorderPriority={handleReorderPriority}
              onUpdateMinVram={handleUpdateCandidateMinVram}
            />
          ) : null}
        </div>

        {/* Right 5 cols: Policy & Submit */}
        <div className="xl:col-span-5">
          <SchedulerPolicyPanel
            draft={draft}
            hasLastSubmitted={Boolean(lastSubmitted)}
            accounts={accounts}
            activeAccountId={activeAccountId}
            deployableTemplates={deployableTemplates}
            draftTemplateCount={draftTemplateCount}
            templateIssue={templateIssue}
            preflightResult={preflightResult}
            isTaskInFlight={isTaskInFlight}
            isPreflighting={preflightMutation.isPending}
            isStarting={startMutation.isPending}
            onRestoreLastSubmitted={handleRestoreLastSubmitted}
            onUpdateDraft={updateDraft}
            onUpdatePolicy={updatePolicy}
            onPreflight={() => preflightMutation.mutate()}
            onStart={() => startMutation.mutate()}
          />
        </div>
      </div>
    </div>
  )
}

export function SchedulerPage() {
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const locationPrefill =
    (location.state as SchedulerLocationState | null)?.dailySchedulePrefill ?? null

  const tabParam = searchParams.get('tab')
  const activeTab: SchedulerModeTab =
    tabParam === 'daily' || (tabParam !== 'immediate' && locationPrefill !== null)
      ? 'daily'
      : 'immediate'

  const handleTabChange = React.useCallback(
    (next: SchedulerModeTab) => {
      const nextParams = new URLSearchParams(searchParams)
      if (next === 'daily') {
        nextParams.set('tab', 'daily')
      } else if (locationPrefill !== null) {
        nextParams.set('tab', 'immediate')
      } else {
        nextParams.delete('tab')
      }
      setSearchParams(nextParams, { replace: true })
    },
    [locationPrefill, searchParams, setSearchParams],
  )

  const workflow = useSchedulerWorkflow(activeTab)

  return (
    <div className="space-y-4">
      <SchedulerModeSwitcher activeTab={activeTab} onChange={handleTabChange} />

      {activeTab === 'daily' ? (
        <div role="tabpanel" id="scheduler-panel-daily" aria-labelledby="scheduler-tab-daily">
          <DailyAutoScheduleView
            draftPolicy={workflow.draft.policy}
            initialPrefill={locationPrefill}
          />
        </div>
      ) : (
        <ImmediateTaskWorkspace workflow={workflow} />
      )}
    </div>
  )
}
