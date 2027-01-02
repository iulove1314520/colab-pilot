import * as React from 'react'
import { toast } from 'sonner'
import {
  useAccounts,
  useAdjustTaskWait,
  useAnalytics,
  useCancelTask,
  useCreateTask,
  useGpus,
  usePauseTask,
  usePreflightScheduler,
  useResumeTask,
  useSessions,
  useSettings,
  useTasks,
} from '@/hooks'
import { formatApiError, formatErrorCode } from '@/lib/domainLabels'
import { validatePolicy } from '@/lib/policyValidation'
import { formatDateTime } from '@/lib/utils'
import { useDraftStore, type SchedulerFormDraft } from '@/stores/draftStore'
import type {
  Bucket,
  Gpu,
  Hardware,
  Page,
  Policy,
  Preflight,
  ScheduleRequest,
  Task,
  TaskState,
} from '@/types/api'
import { updateCandidateMinVram } from './policyUtils'
import {
  buildSingleModePolicy,
  movePriorityCandidate,
  reorderPriorityCandidate,
  resolveEffectiveDraft,
  togglePriorityCandidate,
} from './schedulerPolicyDraftUtils'
import type { BoundTemplateIssue } from './templateSelectionUtils'
import { useBoundTemplateCatalog } from './useBoundTemplateCatalog'

const IN_FLIGHT_TASK_STATUSES: ReadonlySet<TaskState> = new Set([
  'queued',
  'requesting',
  'waiting',
  'paused',
  'reconciling',
])

function hasInFlightTask(page: Page<Task> | undefined): boolean {
  return Boolean(page?.items.some((t) => IN_FLIGHT_TASK_STATUSES.has(t.status)))
}

function useAllocatedSession(activeTask: Task | null, isTaskInFlight: boolean, enabled: boolean) {
  const sessionId =
    activeTask !== null && !isTaskInFlight && activeTask.status === 'succeeded'
      ? activeTask.session_id
      : null
  const { data: sessionsPage } = useSessions({
    enabled: Boolean(enabled && sessionId),
    refetchInterval: false,
  })
  return React.useMemo(() => {
    if (!sessionId) return null
    return sessionsPage?.items.find((s) => s.id === sessionId) ?? null
  }, [sessionId, sessionsPage])
}

interface GuardedScheduleMutationParams {
  mutation: {
    isPending: boolean
    mutate: (payload: ScheduleRequest) => void
  }
  activeAccountId: string
  missingAccountMessage: string
  templateIssue: BoundTemplateIssue | null
  policy: Policy
  templateId: string | null
}

function createGuardedScheduleMutation({
  mutation,
  activeAccountId,
  missingAccountMessage,
  templateIssue,
  policy,
  templateId,
}: GuardedScheduleMutationParams) {
  return {
    isPending: mutation.isPending,
    mutate: () => {
      if (!activeAccountId) {
        toast.error(missingAccountMessage)
        return
      }
      if (templateIssue) {
        toast.warning('当前绑定的自动部署模板已失效或为草稿，请先重置或重新选择可用模板')
        return
      }
      const policyError = Object.values(validatePolicy(policy).errors)[0]
      if (policyError) {
        toast.warning(`请先修正策略参数：${policyError}`)
        return
      }
      mutation.mutate({ account_id: activeAccountId, policy, template_id: templateId })
    },
  }
}

export function useSchedulerWorkflow(activeTab: 'immediate' | 'daily' = 'immediate') {
  const isImmediateTab = activeTab === 'immediate'
  const storedDraft = useDraftStore((s) => s.schedulerDraft)
  const policySource = useDraftStore((s) => s.policySource)
  const lastSubmitted = useDraftStore((s) => s.lastSubmittedScheduler)
  const updateDraftStore = useDraftStore((s) => s.updateSchedulerDraft)
  const setDraft = useDraftStore((s) => s.setSchedulerDraft)
  const resetPolicyToSystem = useDraftStore((s) => s.resetSchedulerPolicyToSystem)
  const recordLastSubmitted = useDraftStore((s) => s.recordLastSubmittedScheduler)

  const [preflightResult, setPreflightResult] = React.useState<Preflight | null>(null)
  const [adjustWaitError, setAdjustWaitError] = React.useState<string | null>(null)

  const {
    data: settingsData,
    isLoading: settingsLoading,
    isError: settingsError,
  } = useSettings()

  const systemDefaultPolicy = settingsData?.policy ?? null
  const claimMinutes = settingsData?.claim_minutes ?? 15
  const isPolicyCustomized = policySource === 'custom'

  const draft = React.useMemo(
    () => resolveEffectiveDraft(storedDraft, isPolicyCustomized, systemDefaultPolicy),
    [storedDraft, isPolicyCustomized, systemDefaultPolicy],
  )

  const updateDraft = React.useCallback(
    (patch: Partial<SchedulerFormDraft>) => {
      if (patch.mode !== undefined || patch.policy !== undefined) {
        updateDraftStore({
          mode: patch.mode ?? draft.mode,
          policy: patch.policy ?? draft.policy,
          ...(patch.accountId !== undefined ? { accountId: patch.accountId } : {}),
          ...(patch.templateId !== undefined ? { templateId: patch.templateId } : {}),
        })
        return
      }
      updateDraftStore(patch)
    },
    [draft.mode, draft.policy, updateDraftStore],
  )

  const updatePolicy = React.useCallback(
    (patch: Partial<Policy>) => {
      updateDraftStore({
        mode: draft.mode,
        policy: { ...draft.policy, ...patch },
      })
    },
    [draft.mode, draft.policy, updateDraftStore],
  )

  const { data: accountsPage } = useAccounts({ enabled: isImmediateTab })

  const accounts = React.useMemo(() => accountsPage?.items ?? [], [accountsPage])

  const activeAccountId =
    draft.accountId && accounts.some((a) => a.id === draft.accountId)
      ? draft.accountId
      : (accounts[0]?.id ?? '')

  const { data: gpusPage, isLoading: gpusLoading, isError: gpusError, error: gpusErrorDetail, refetch: refetchGpus } = useGpus(undefined, { enabled: isImmediateTab })

  const { data: gpuAnalytics } = useAnalytics({ group_by: 'gpu' }, { enabled: isImmediateTab })

  const { data: tasksPage } = useTasks(
    { limit: 10, offset: 0 },
    {
      enabled: isImmediateTab,
      refetchInterval: isImmediateTab ? undefined : false,
      refetchWhen: hasInFlightTask,
    },
  )

  const hardwareList = React.useMemo(() => gpusPage?.items ?? [], [gpusPage])
  const { templates, deployableTemplates, draftTemplateCount, templateIssue } =
    useBoundTemplateCatalog(draft.templateId)

  const statsByGpu = React.useMemo(
    () => new Map<string, Bucket>((gpuAnalytics?.items ?? []).map((b) => [b.key, b])),
    [gpuAnalytics],
  )

  const hwByGpu = React.useMemo(
    () => new Map<Gpu, Hardware>(hardwareList.map((h) => [h.gpu, h])),
    [hardwareList],
  )

  const activeTask = React.useMemo(() => {
    const list = tasksPage?.items ?? []
    return list.find((t) => IN_FLIGHT_TASK_STATUSES.has(t.status)) ?? list[0] ?? null
  }, [tasksPage])

  const isTaskInFlight =
    activeTask !== null && IN_FLIGHT_TASK_STATUSES.has(activeTask.status)

  const allocatedSession = useAllocatedSession(activeTask, isTaskInFlight, isImmediateTab)

  const preflightBase = usePreflightScheduler({
    onSuccess: (res) => {
      setPreflightResult(res)
      if (res.allowed) {
        toast.success('预检通过，当前仅作检查，尚未发起 GPU 申请')
      } else {
        const blockerText = res.blockers.map((code) => formatErrorCode(code)).join('、')
        toast.warning(`预检未通过：${blockerText || '候选 GPU 被阻断'}`)
      }
    },
    onError: (err) => toast.error(formatApiError(err, '预检请求失败')),
  })

  const preflightMutation = createGuardedScheduleMutation({
    mutation: preflightBase,
    activeAccountId,
    missingAccountMessage: '请先选择或授权 Google 账号',
    templateIssue,
    policy: draft.policy,
    templateId: draft.templateId,
  })

  const startBase = useCreateTask({
    onSuccess: () => {
      recordLastSubmitted({ ...draft, accountId: activeAccountId })
      toast.success('GPU 调度任务已提交')
    },
    onError: (err) => toast.error(formatApiError(err, '启动调度失败')),
  })

  const startMutation = createGuardedScheduleMutation({
    mutation: startBase,
    activeAccountId,
    missingAccountMessage: '请先在账号管理页面完成 Google OAuth 授权',
    templateIssue,
    policy: draft.policy,
    templateId: draft.templateId,
  })

  const pauseMutation = usePauseTask({
    onSuccess: () => {
      toast.info('调度任务已暂停（绝对截止时间保持不变）')
    },
    onError: (err) => toast.error(formatApiError(err, '暂停调度任务失败')),
  })

  const resumeMutation = useResumeTask({
    onSuccess: () => {
      toast.success('调度任务已恢复')
    },
    onError: (err) => toast.error(formatApiError(err, '恢复调度任务失败')),
  })

  const cancelMutation = useCancelTask({
    onSuccess: () => {
      toast.info('调度任务已取消')
    },
    onError: (err) => toast.error(formatApiError(err, '取消调度任务失败')),
  })

  const adjustWaitMutation = useAdjustTaskWait({
    onMutate: () => {
      setAdjustWaitError(null)
    },
    onSuccess: (updated) => {
      setAdjustWaitError(null)
      toast.success(`排队截止时间已更新至 ${formatDateTime(updated.deadline)}`)
    },
    onError: (err) => {
      const msg = formatApiError(err, '调整排队截止时间失败')
      setAdjustWaitError(msg)
      toast.error(msg)
    },
  })

  const handleModeChange = React.useCallback(
    (mode: 'single' | 'priority') => {
      if (mode === 'single') {
        updateDraft({ mode: 'single', policy: buildSingleModePolicy(draft.policy) })
        return
      }
      updateDraft({ mode: 'priority' })
    },
    [draft.policy, updateDraft],
  )

  const handleToggleGpu = React.useCallback(
    (gpu: Gpu) => {
      const { next, blockedLastRemoval } = togglePriorityCandidate(
        draft.policy.priority,
        draft.mode,
        gpu,
      )
      if (blockedLastRemoval) {
        toast.warning('至少保留一个目标 GPU 型号')
        return
      }
      updatePolicy({ priority: next })
    },
    [draft.mode, draft.policy.priority, updatePolicy],
  )

  const handleMovePriority = React.useCallback(
    (gpu: Gpu, dir: -1 | 1) => {
      const next = movePriorityCandidate(draft.policy.priority, gpu, dir)
      if (next) updatePolicy({ priority: next })
    },
    [draft.policy.priority, updatePolicy],
  )

  const handleReorderPriority = React.useCallback(
    (fromGpu: Gpu, toGpu: Gpu) => {
      const next = reorderPriorityCandidate(draft.policy.priority, fromGpu, toGpu)
      if (next) updatePolicy({ priority: next })
    },
    [draft.policy.priority, updatePolicy],
  )

  const handleUpdateCandidateMinVram = React.useCallback(
    (gpu: Gpu, minVramMib: number) => {
      updatePolicy({
        priority: updateCandidateMinVram(draft.policy.priority, gpu, minVramMib),
      })
    },
    [draft.policy.priority, updatePolicy],
  )

  const handleResetPolicyToSystemDefault = React.useCallback(() => {
    resetPolicyToSystem(systemDefaultPolicy)
    toast.success(
      systemDefaultPolicy ? '已恢复系统默认策略' : '已切换回系统默认策略（待系统设置同步）',
    )
  }, [resetPolicyToSystem, systemDefaultPolicy])

  const handleRestoreLastSubmitted = React.useCallback(() => {
    if (!lastSubmitted) return
    setDraft(lastSubmitted)
    toast.info('已恢复上一次提交的策略')
  }, [lastSubmitted, setDraft])

  return {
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
    templates,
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
    clearAdjustWaitError: () => setAdjustWaitError(null),
  }
}
