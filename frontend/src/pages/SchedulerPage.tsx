import * as React from 'react'
import { ActiveTaskPanel } from '@/components/scheduler/ActiveTaskPanel'
import { FinishedTaskBanner } from '@/components/scheduler/FinishedTaskBanner'
import { FinishedTaskDiagnosticsDrawer } from '@/components/scheduler/FinishedTaskDiagnosticsDrawer'
import { GpuHardwareSelector } from '@/components/scheduler/GpuHardwareSelector'
import { GpuPriorityQueuePanel } from '@/components/scheduler/GpuPriorityQueuePanel'
import { SchedulerPolicyPanel } from '@/components/scheduler/SchedulerPolicyPanel'
import { useSchedulerWorkflow } from '@/components/scheduler/useSchedulerWorkflow'
import { ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'

export function SchedulerPage() {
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
    templates,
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
  } = useSchedulerWorkflow()

  if (gpusLoading) return <PageLoadingSkeleton cards={5} />
  if (gpusError || !gpusPage) return <ErrorState onRetry={() => void refetchGpus()} />

  const finishedTask = activeTask && !isTaskInFlight ? activeTask : null

  return (
    <div className="space-y-4">
      {/* Live Scheduler Task Panel (only inline while task is in flight) */}
      {activeTask && isTaskInFlight ? (
        <ActiveTaskPanel
          key={activeTask.id}
          task={activeTask}
          isTaskInFlight={isTaskInFlight}
          isPausing={pauseMutation.isPending}
          isResuming={resumeMutation.isPending}
          isCancelling={cancelMutation.isPending}
          onPause={(id) => pauseMutation.mutate(id)}
          onResume={(id) => resumeMutation.mutate(id)}
          onCancel={(id, onSuccess) => cancelMutation.mutate(id, { onSuccess })}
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
            templates={templates}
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
