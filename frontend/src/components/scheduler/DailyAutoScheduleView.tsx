import * as React from 'react'
import { InlineErrorBanner, PageLoadingSkeleton } from '@/components/ui/StateViews'
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog'
import { useSettings, useUnsavedChangesGuard } from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import type { Policy } from '@/types/api'
import { DailySchedulePolicyPanel } from './DailySchedulePolicyPanel'
import { DailyScheduleStatusPanel } from './DailyScheduleStatusPanel'
import { DailyScheduleWindowForm } from './DailyScheduleWindowForm'
import type { DailySchedulePrefill } from './dailyScheduleUtils'
import { useDailyScheduleForm } from './useDailyScheduleForm'

interface DailyAutoScheduleViewProps {
  draftPolicy: Policy
  initialPrefill: DailySchedulePrefill | null
  onDirtyChange?: (dirty: boolean) => void
}

export function DailyAutoScheduleView({
  draftPolicy,
  initialPrefill,
  onDirtyChange,
}: DailyAutoScheduleViewProps) {
  const settingsQuery = useSettings()
  const {
    schedule,
    isLoading,
    isError,
    error,
    refetch,
    form,
    deployableTemplates,
    draftTemplateCount,
    templateIssue,
    isTemplateBlockingSave,
    isDirty,
    activePrefill,
    validation,
    hasSubmittedAttempt,
    submitError,
    isSaving,
    updateField,
    toggleWeekday,
    updateCustomPolicy,
    handleSyncDraftPolicy,
    handleResetToServer,
    dismissPrefill,
    handleSave,
  } = useDailyScheduleForm(draftPolicy, initialPrefill)

  const unsavedGuard = useUnsavedChangesGuard(isDirty)

  React.useEffect(() => {
    onDirtyChange?.(isDirty)
    return () => {
      onDirtyChange?.(false)
    }
  }, [isDirty, onDirtyChange])

  if (isLoading) {
    return <PageLoadingSkeleton cards={3} />
  }

  if (isError || !schedule) {
    return (
      <InlineErrorBanner
        title="每日定时调度配置加载失败"
        message={formatApiError(error)}
        onRetry={() => void refetch()}
      />
    )
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-7">
        <DailyScheduleStatusPanel
          schedule={schedule}
          enabled={form.enabled}
          activePrefill={activePrefill}
          onToggleEnabled={(checked) => updateField('enabled', checked)}
          onDismissPrefill={dismissPrefill}
          onResetToServer={handleResetToServer}
        />

        <DailyScheduleWindowForm
          timezone={form.timezone}
          startTime={form.start_time}
          endTime={form.end_time}
          weekdays={form.weekdays}
          validation={validation}
          showErrors={hasSubmittedAttempt}
          onTimezoneChange={(tz) => updateField('timezone', tz)}
          onStartTimeChange={(val) => updateField('start_time', val)}
          onEndTimeChange={(val) => updateField('end_time', val)}
          onToggleWeekday={toggleWeekday}
        />
      </div>

      <div className="lg:col-span-5">
        <DailySchedulePolicyPanel
          useCustomPolicy={form.useCustomPolicy}
          customPolicy={form.customPolicy}
          draftPolicy={draftPolicy}
          defaultPolicy={settingsQuery.data?.policy ?? null}
          defaultPolicyLoading={settingsQuery.isLoading}
          defaultPolicyError={settingsQuery.isError}
          templateId={form.template_id}
          deployableTemplates={deployableTemplates}
          draftTemplateCount={draftTemplateCount}
          templateIssue={templateIssue}
          isTemplateBlockingSave={isTemplateBlockingSave}
          validation={validation}
          isDirty={isDirty}
          isSaving={isSaving}
          submitError={submitError}
          onToggleCustomPolicy={(checked) => updateField('useCustomPolicy', checked)}
          onUpdateCustomPolicy={updateCustomPolicy}
          onSyncDraftPolicy={handleSyncDraftPolicy}
          onTemplateChange={(tplId) => updateField('template_id', tplId)}
          onReset={handleResetToServer}
          onSave={handleSave}
        />
      </div>

      <UnsavedChangesDialog
        guard={unsavedGuard}
        title="放弃未保存的每日定时配置？"
        description="每日自动定时调度有尚未保存的更改，离开当前页面将丢失这些修改。"
      />
    </div>
  )
}
