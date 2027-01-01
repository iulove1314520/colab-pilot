import * as React from 'react'
import { toast } from 'sonner'
import {
  useAutoSchedule,
  usePluginSchemas,
  useTemplates,
  useUpdateAutoSchedule,
} from '@/hooks'
import { getErrorMessage } from '@/lib/utils'
import type { AutoScheduleInput, Policy } from '@/types/api'
import {
  applyPrefillToForm,
  clonePolicy,
  formFromSchedule,
  isReadOnlyUnsupportedError,
  normalizeWeekdays,
  validateDailyScheduleForm,
  type DailyScheduleFormState,
  type DailySchedulePrefill,
} from './dailyScheduleUtils'
import {
  buildSchemaByKind,
  partitionTemplatesByDeployability,
  resolveBoundTemplateIssue,
} from './templateSelectionUtils'

const FALLBACK_FORM: DailyScheduleFormState = {
  enabled: false,
  timezone: 'UTC',
  start_time: '02:00',
  end_time: '08:00',
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  useCustomPolicy: false,
  customPolicy: {
    priority: [{ gpu: 'L4', min_vram_mib: 0 }],
    min_vram_mib: 0,
    max_cu_per_hour: null,
    max_wait_seconds: 7200,
    retry: {
      initial_seconds: 60,
      cap_seconds: 180,
      multiplier: 2,
      jitter_fraction: 0.2,
    },
  },
  template_id: null,
}

export function useDailyScheduleForm(
  draftPolicy: Policy,
  initialPrefill: DailySchedulePrefill | null,
) {
  const scheduleQuery = useAutoSchedule()
  const templatesQuery = useTemplates()
  const schemasQuery = usePluginSchemas()
  const [draftOverride, setDraftOverride] = React.useState<DailyScheduleFormState | null>(null)
  const [dismissedPrefill, setDismissedPrefill] = React.useState<DailySchedulePrefill | null>(null)
  const [bannerDismissedFor, setBannerDismissedFor] = React.useState<DailySchedulePrefill | null>(
    null,
  )
  const [hasSubmittedAttempt, setHasSubmittedAttempt] = React.useState(false)
  const [submitError, setSubmitError] = React.useState<{
    message: string
    isReadOnly: boolean
  } | null>(null)

  const prefillForForm =
    initialPrefill && initialPrefill !== dismissedPrefill ? initialPrefill : null
  const activePrefill =
    prefillForForm && initialPrefill !== bannerDismissedFor ? prefillForForm : null

  const serverForm = React.useMemo<DailyScheduleFormState>(() => {
    if (scheduleQuery.data) {
      return formFromSchedule(scheduleQuery.data, draftPolicy)
    }
    return { ...FALLBACK_FORM, customPolicy: clonePolicy(draftPolicy) }
  }, [scheduleQuery.data, draftPolicy])

  const prefilledForm = React.useMemo<DailyScheduleFormState>(() => {
    if (!prefillForForm) return serverForm
    return applyPrefillToForm(serverForm, prefillForForm, draftPolicy)
  }, [serverForm, prefillForForm, draftPolicy])

  const form = draftOverride ?? prefilledForm
  const isDirty = draftOverride !== null || prefillForForm !== null

  const templates = React.useMemo(() => templatesQuery.data?.items ?? [], [templatesQuery.data])
  const schemaByKind = React.useMemo(
    () => buildSchemaByKind(schemasQuery.data?.items ?? []),
    [schemasQuery.data],
  )
  const { deployableTemplates, draftTemplates } = React.useMemo(
    () => partitionTemplatesByDeployability(templates, schemaByKind),
    [templates, schemaByKind],
  )
  const draftTemplateCount = draftTemplates.length
  const templateCatalogReady = templatesQuery.isSuccess && schemasQuery.isSuccess
  const templateIssue = React.useMemo(
    () =>
      resolveBoundTemplateIssue({
        templateId: form.template_id,
        templates,
        schemaByKind,
        ready: templateCatalogReady,
      }),
    [form.template_id, templates, schemaByKind, templateCatalogReady],
  )
  const isTemplateBlockingSave = form.enabled && templateIssue !== null

  const updateMutation = useUpdateAutoSchedule({
    onSuccess: (updated) => {
      setDraftOverride(null)
      setDismissedPrefill(initialPrefill)
      setBannerDismissedFor(initialPrefill)
      setHasSubmittedAttempt(false)
      setSubmitError(null)
      toast.success(updated.enabled ? '每日自动定时调度已保存并启用' : '每日自动定时调度已保存')
    },
    onError: (err) => {
      const readOnly = isReadOnlyUnsupportedError(err)
      const message = readOnly
        ? '当前后端处于只读模式，不允许启用每日自动定时调度。您可以先关闭“启用”开关保存时间窗口配置，或在服务端开启调度权限后再启用。'
        : (getErrorMessage(err) ?? '保存每日定时调度失败')
      setSubmitError({ message, isReadOnly: readOnly })
    },
  })

  const validation = React.useMemo(() => validateDailyScheduleForm(form), [form])

  const updateField = React.useCallback(
    <K extends keyof DailyScheduleFormState>(key: K, value: DailyScheduleFormState[K]) => {
      setDraftOverride((prev) => ({ ...(prev ?? prefilledForm), [key]: value }))
      setSubmitError(null)
    },
    [prefilledForm],
  )

  const toggleWeekday = React.useCallback(
    (isoDay: number) => {
      setDraftOverride((prev) => {
        const current = prev ?? prefilledForm
        const exists = current.weekdays.includes(isoDay)
        const next = exists
          ? current.weekdays.filter((d) => d !== isoDay)
          : normalizeWeekdays([...current.weekdays, isoDay])
        return { ...current, weekdays: next }
      })
      setSubmitError(null)
    },
    [prefilledForm],
  )

  const updateCustomPolicy = React.useCallback(
    (patch: Partial<Policy>) => {
      setDraftOverride((prev) => {
        const current = prev ?? prefilledForm
        return {
          ...current,
          customPolicy: { ...current.customPolicy, ...patch },
        }
      })
      setSubmitError(null)
    },
    [prefilledForm],
  )

  const handleSyncDraftPolicy = React.useCallback(() => {
    setDraftOverride((prev) => ({
      ...(prev ?? prefilledForm),
      useCustomPolicy: true,
      customPolicy: clonePolicy(draftPolicy),
    }))
    setSubmitError(null)
    toast.info('已同步当前即时任务的 GPU 顺位与策略参数')
  }, [draftPolicy, prefilledForm])

  const handleResetToServer = React.useCallback(() => {
    setDraftOverride(null)
    setDismissedPrefill(initialPrefill)
    setBannerDismissedFor(initialPrefill)
    setHasSubmittedAttempt(false)
    setSubmitError(null)
  }, [initialPrefill])

  const dismissPrefill = React.useCallback(() => {
    setBannerDismissedFor(initialPrefill)
  }, [initialPrefill])

  const handleSave = React.useCallback(() => {
    setHasSubmittedAttempt(true)
    setSubmitError(null)
    if (!validation.valid) {
      return
    }
    if (isTemplateBlockingSave) {
      setSubmitError({
        message: '当前绑定的自动部署模板已失效或为草稿，请先重置为「不自动部署」或重新选择可用模板后再启用保存。',
        isReadOnly: false,
      })
      return
    }
    const payload: AutoScheduleInput = {
      enabled: form.enabled,
      timezone: form.timezone.trim(),
      start_time: form.start_time,
      end_time: form.end_time,
      weekdays: normalizeWeekdays(form.weekdays),
      policy: form.useCustomPolicy ? form.customPolicy : null,
      template_id: form.template_id,
    }
    updateMutation.mutate(payload)
  }, [form, isTemplateBlockingSave, updateMutation, validation.valid])

  return {
    schedule: scheduleQuery.data ?? null,
    isLoading: scheduleQuery.isLoading,
    isError: scheduleQuery.isError,
    error: scheduleQuery.error,
    refetch: scheduleQuery.refetch,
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
    isSaving: updateMutation.isPending,
    updateField,
    toggleWeekday,
    updateCustomPolicy,
    handleSyncDraftPolicy,
    handleResetToServer,
    dismissPrefill,
    handleSave,
  }
}
