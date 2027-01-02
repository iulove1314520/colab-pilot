import * as React from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { PageHeader } from '@/components/layout/PageHeader'
import { ActiveTaskPanel } from '@/components/scheduler/ActiveTaskPanel'
import { DailyAutoScheduleView } from '@/components/scheduler/DailyAutoScheduleView'
import type { DailySchedulePrefill } from '@/components/scheduler/dailyScheduleUtils'
import { FinishedTaskBanner } from '@/components/scheduler/FinishedTaskBanner'
import { FinishedTaskDiagnosticsDrawer } from '@/components/scheduler/FinishedTaskDiagnosticsDrawer'
import { GpuHardwareSelector } from '@/components/scheduler/GpuHardwareSelector'
import { GpuPriorityQueuePanel } from '@/components/scheduler/GpuPriorityQueuePanel'
import { MobileSchedulerActionBar } from '@/components/scheduler/MobileSchedulerActionBar'
import { SchedulerPolicyPanel } from '@/components/scheduler/SchedulerPolicyPanel'
import { useSchedulerWorkflow } from '@/components/scheduler/useSchedulerWorkflow'
import { ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs'
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog'
import { useUnsavedChangesGuard } from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'

type SchedulerModeTab = 'immediate' | 'daily'

interface SchedulerLocationState {
  dailySchedulePrefill?: DailySchedulePrefill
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
    isPolicyCustomized,
    systemDefaultPolicy,
    claimMinutes,
    settingsLoading,
    settingsError,
    lastSubmitted,
    accounts,
    activeAccountId,
    gpusPage,
    gpusLoading,
    gpusError,
    gpusErrorDetail,
    refetchGpus,
    hardwareList,
    statsByGpu,
    hwByGpu,
    deployableTemplates,
    draftTemplateCount,
    templateIssue,
    activeTask,
    allocatedSession,
    isTaskInFlight,
    preflightResult,
    updateDraft,
    updatePolicy,
    handleModeChange,
    handleToggleGpu,
    handleMovePriority,
    handleReorderPriority,
    handleUpdateCandidateMinVram,
    handleResetPolicyToSystemDefault,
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
  if (gpusError || !gpusPage) {
    return (
      <ErrorState
        message={formatApiError(gpusErrorDetail, '无法加载 GPU 硬件列表，请稍后重试')}
        onRetry={() => void refetchGpus()}
      />
    )
  }

  const finishedTask = activeTask && !isTaskInFlight ? activeTask : null

  return (
    <div data-testid="immediate-task-workspace" className="space-y-4 pb-20 lg:pb-0">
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
              allocatedSession={allocatedSession}
              claimMinutes={claimMinutes}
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
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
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
        <div className="lg:col-span-5">
          <SchedulerPolicyPanel
            draft={draft}
            isPolicyCustomized={isPolicyCustomized}
            systemDefaultPolicy={systemDefaultPolicy}
            settingsLoading={settingsLoading}
            settingsError={settingsError}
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
            onResetPolicyToSystemDefault={handleResetPolicyToSystemDefault}
            onRestoreLastSubmitted={handleRestoreLastSubmitted}
            onUpdateDraft={updateDraft}
            onUpdatePolicy={updatePolicy}
            onPreflight={() => preflightMutation.mutate()}
            onStart={() => startMutation.mutate()}
          />
        </div>
      </div>

      <MobileSchedulerActionBar
        policy={draft.policy}
        activeAccountId={activeAccountId}
        hasTemplateIssue={Boolean(templateIssue)}
        isTaskInFlight={isTaskInFlight}
        isPreflighting={preflightMutation.isPending}
        isStarting={startMutation.isPending}
        onPreflight={() => preflightMutation.mutate()}
        onStart={() => startMutation.mutate()}
      />
    </div>
  )
}

export function SchedulerPage() {
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const locationPrefill =
    (location.state as SchedulerLocationState | null)?.dailySchedulePrefill ?? null

  const [isDailyDirty, setIsDailyDirty] = React.useState(false)
  const tabParam = searchParams.get('tab')
  const activeTab: SchedulerModeTab =
    tabParam === 'daily' || (tabParam !== 'immediate' && locationPrefill !== null)
      ? 'daily'
      : 'immediate'

  const tabSwitchGuard = useUnsavedChangesGuard(activeTab === 'daily' && isDailyDirty, {
    enableBeforeUnload: false,
  })

  const handleTabChange = React.useCallback(
    (next: SchedulerModeTab) => {
      if (next === activeTab) return
      const applySwitch = () => {
        const nextParams = new URLSearchParams(searchParams)
        if (next === 'daily') {
          nextParams.set('tab', 'daily')
        } else if (locationPrefill !== null) {
          nextParams.set('tab', 'immediate')
        } else {
          nextParams.delete('tab')
        }
        setSearchParams(nextParams, { replace: true })
      }
      if (activeTab === 'daily' && isDailyDirty) {
        tabSwitchGuard.guardAction(applySwitch)
        return
      }
      applySwitch()
    },
    [activeTab, isDailyDirty, locationPrefill, searchParams, setSearchParams, tabSwitchGuard],
  )

  const workflow = useSchedulerWorkflow(activeTab)

  return (
    <div className="space-y-4">
      <PageHeader
        title="GPU 调度"
        description="配置 GPU 候选顺位、退避重试策略，或启用每日自动定时申请"
      />
      <Tabs value={activeTab} onValueChange={handleTabChange} idPrefix="scheduler" className="space-y-4">
        <TabsList aria-label="调度模式切换">
          <TabsTrigger value="immediate">立即申请任务</TabsTrigger>
          <TabsTrigger value="daily">每日自动定时</TabsTrigger>
        </TabsList>

        <TabsContent value="immediate">
          <ImmediateTaskWorkspace workflow={workflow} />
        </TabsContent>

        <TabsContent value="daily">
          <DailyAutoScheduleView
            draftPolicy={workflow.draft.policy}
            initialPrefill={locationPrefill}
            onDirtyChange={setIsDailyDirty}
          />
        </TabsContent>
      </Tabs>

      <UnsavedChangesDialog
        guard={tabSwitchGuard}
        blockRouteLeave={false}
        title="放弃未保存的每日定时配置？"
        description="切换到「立即申请任务」将丢失当前未保存的每日自动定时修改。"
      />
    </div>
  )
}
