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
  usePluginSchemas,
  usePreflightScheduler,
  useResumeTask,
  useTasks,
  useTemplates,
} from '@/hooks'
import { formatApiError, formatErrorCode } from '@/lib/domainLabels'
import { formatDateTime } from '@/lib/utils'
import { useDraftStore } from '@/stores/draftStore'
import type { Bucket, Gpu, Hardware, Page, Preflight, Task, TaskState } from '@/types/api'
import {
  buildSchemaByKind,
  partitionTemplatesByDeployability,
  resolveBoundTemplateIssue,
} from './templateSelectionUtils'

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

export function useSchedulerWorkflow(activeTab: 'immediate' | 'daily' = 'immediate') {
  const isImmediateTab = activeTab === 'immediate'
  const draft = useDraftStore((s) => s.schedulerDraft)
  const lastSubmitted = useDraftStore((s) => s.lastSubmittedScheduler)
  const updateDraft = useDraftStore((s) => s.updateSchedulerDraft)
  const updatePolicy = useDraftStore((s) => s.updateSchedulerPolicy)
  const setDraft = useDraftStore((s) => s.setSchedulerDraft)
  const recordLastSubmitted = useDraftStore((s) => s.recordLastSubmittedScheduler)

  const [preflightResult, setPreflightResult] = React.useState<Preflight | null>(null)
  const [adjustWaitError, setAdjustWaitError] = React.useState<string | null>(null)

  const { data: accountsPage } = useAccounts()

  const accounts = React.useMemo(() => accountsPage?.items ?? [], [accountsPage])

  const activeAccountId =
    draft.accountId && accounts.some((a) => a.id === draft.accountId)
      ? draft.accountId
      : (accounts[0]?.id ?? '')

  const {
    data: gpusPage,
    isLoading: gpusLoading,
    isError: gpusError,
    refetch: refetchGpus,
  } = useGpus(activeAccountId || undefined)

  const { data: gpuAnalytics } = useAnalytics({ group_by: 'gpu' })

  const { data: tasksPage } = useTasks(
    { limit: 10, offset: 0 },
    {
      enabled: isImmediateTab,
      refetchInterval: isImmediateTab ? undefined : false,
      refetchWhen: hasInFlightTask,
    },
  )

  const templatesQuery = useTemplates()
  const schemasQuery = usePluginSchemas()

  const hardwareList = React.useMemo(() => gpusPage?.items ?? [], [gpusPage])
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
        templateId: draft.templateId,
        templates,
        schemaByKind,
        ready: templateCatalogReady,
      }),
    [draft.templateId, templates, schemaByKind, templateCatalogReady],
  )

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

  const preflightBase = usePreflightScheduler({
    onSuccess: (res) => {
      setPreflightResult(res)
      if (res.allowed) {
        toast.success('预检通过（非绑定评估，未触发申请）')
      } else {
        const blockerText = res.blockers.map((code) => formatErrorCode(code)).join('、')
        toast.warning(`预检未通过：${blockerText || '候选 GPU 被阻断'}`)
      }
    },
    onError: (err) => toast.error(formatApiError(err, '预检请求失败')),
  })

  const preflightMutation = {
    isPending: preflightBase.isPending,
    mutate: () => {
      if (!activeAccountId) {
        toast.error('请先选择或授权 Google 账号')
        return
      }
      if (templateIssue) {
        toast.warning('当前绑定的自动部署模板已失效或为草稿，请先重置或重新选择可用模板')
        return
      }
      preflightBase.mutate({
        account_id: activeAccountId,
        policy: draft.policy,
        template_id: draft.templateId,
      })
    },
  }

  const startBase = useCreateTask({
    onSuccess: () => {
      recordLastSubmitted({ ...draft, accountId: activeAccountId })
      toast.success('GPU 调度任务已提交')
    },
    onError: (err) => toast.error(formatApiError(err, '启动调度失败')),
  })

  const startMutation = {
    isPending: startBase.isPending,
    mutate: () => {
      if (!activeAccountId) {
        toast.error('请先在账号管理页面完成 Google OAuth 授权')
        return
      }
      if (templateIssue) {
        toast.warning('当前绑定的自动部署模板已失效或为草稿，请先重置或重新选择可用模板')
        return
      }
      startBase.mutate({
        account_id: activeAccountId,
        policy: draft.policy,
        template_id: draft.templateId,
      })
    },
  }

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
        updateDraft({
          mode: 'single',
          policy: {
            ...draft.policy,
            priority: [draft.policy.priority[0] ?? { gpu: 'L4', min_vram_mib: 0 }],
          },
        })
        return
      }
      updateDraft({ mode: 'priority' })
    },
    [draft.policy, updateDraft],
  )

  const handleToggleGpu = React.useCallback(
    (gpu: Gpu) => {
      const defaultMinVram = gpu === 'A100' ? 80000 : 0
      if (draft.mode === 'single') {
        updatePolicy({ priority: [{ gpu, min_vram_mib: defaultMinVram }] })
        return
      }
      const exists = draft.policy.priority.some((c) => c.gpu === gpu)
      if (exists) {
        if (draft.policy.priority.length === 1) {
          toast.warning('至少保留一个目标 GPU 型号')
          return
        }
        updatePolicy({
          priority: draft.policy.priority.filter((c) => c.gpu !== gpu),
        })
      } else {
        updatePolicy({
          priority: [...draft.policy.priority, { gpu, min_vram_mib: defaultMinVram }],
        })
      }
    },
    [draft.mode, draft.policy.priority, updatePolicy],
  )

  const handleMovePriority = React.useCallback(
    (gpu: Gpu, dir: -1 | 1) => {
      const idx = draft.policy.priority.findIndex((c) => c.gpu === gpu)
      if (idx === -1) return
      const nextIdx = idx + dir
      if (nextIdx < 0 || nextIdx >= draft.policy.priority.length) return
      const copy = [...draft.policy.priority]
      const [moved] = copy.splice(idx, 1)
      copy.splice(nextIdx, 0, moved)
      updatePolicy({ priority: copy })
    },
    [draft.policy.priority, updatePolicy],
  )

  const handleReorderPriority = React.useCallback(
    (fromGpu: Gpu, toGpu: Gpu) => {
      if (fromGpu === toGpu) return
      const copy = [...draft.policy.priority]
      const fromIdx = copy.findIndex((c) => c.gpu === fromGpu)
      const toIdx = copy.findIndex((c) => c.gpu === toGpu)
      if (fromIdx === -1 || toIdx === -1) return
      const [moved] = copy.splice(fromIdx, 1)
      copy.splice(toIdx, 0, moved)
      updatePolicy({ priority: copy })
    },
    [draft.policy.priority, updatePolicy],
  )

  const handleUpdateCandidateMinVram = React.useCallback(
    (gpu: Gpu, minVramMib: number) => {
      updatePolicy({
        priority: draft.policy.priority.map((c) =>
          c.gpu === gpu ? { ...c, min_vram_mib: minVramMib } : c,
        ),
      })
    },
    [draft.policy.priority, updatePolicy],
  )

  const handleRestoreLastSubmitted = React.useCallback(() => {
    if (!lastSubmitted) return
    setDraft(lastSubmitted)
    toast.info('已恢复上一次提交的策略')
  }, [lastSubmitted, setDraft])

  return {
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
    clearAdjustWaitError: () => setAdjustWaitError(null),
  }
}
