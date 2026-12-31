import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { generateIdempotencyKey } from '@/api/client'
import { api, queryKeys } from '@/api/endpoints'
import { useDraftStore } from '@/stores/draftStore'
import type { Bucket, Gpu, Hardware, Preflight, TaskState } from '@/types/api'

const IN_FLIGHT_TASK_STATUSES: ReadonlySet<TaskState> = new Set([
  'queued',
  'requesting',
  'waiting',
  'paused',
  'reconciling',
])

export function useSchedulerWorkflow() {
  const queryClient = useQueryClient()
  const draft = useDraftStore((s) => s.schedulerDraft)
  const lastSubmitted = useDraftStore((s) => s.lastSubmittedScheduler)
  const updateDraft = useDraftStore((s) => s.updateSchedulerDraft)
  const updatePolicy = useDraftStore((s) => s.updateSchedulerPolicy)
  const setDraft = useDraftStore((s) => s.setSchedulerDraft)
  const recordLastSubmitted = useDraftStore((s) => s.recordLastSubmittedScheduler)

  const [preflightResult, setPreflightResult] = React.useState<Preflight | null>(null)

  const { data: accountsPage } = useQuery({
    queryKey: queryKeys.accounts,
    queryFn: () => api.getAccounts(),
  })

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
  } = useQuery({
    queryKey: queryKeys.gpus(activeAccountId || undefined),
    queryFn: () => api.getGpus(activeAccountId || undefined),
  })

  const { data: gpuAnalytics } = useQuery({
    queryKey: queryKeys.analytics('gpu'),
    queryFn: () => api.getAnalytics({ group_by: 'gpu' }),
  })

  const { data: tasksPage } = useQuery({
    queryKey: queryKeys.tasks,
    queryFn: () => api.getTasks(10, 0),
    refetchInterval: 4000,
  })

  const { data: templatesPage } = useQuery({
    queryKey: queryKeys.templates,
    queryFn: () => api.getTemplates(),
  })

  const hardwareList = React.useMemo(() => gpusPage?.items ?? [], [gpusPage])
  const templates = React.useMemo(() => templatesPage?.items ?? [], [templatesPage])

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

  const preflightMutation = useMutation({
    mutationFn: () => {
      if (!activeAccountId) throw new Error('请先选择或授权 Google 账号')
      return api.preflightScheduler(
        {
          account_id: activeAccountId,
          policy: draft.policy,
          template_id: draft.templateId,
        },
        generateIdempotencyKey(),
      )
    },
    onSuccess: (res) => {
      setPreflightResult(res)
      if (res.allowed) {
        toast.success('预检通过（非绑定评估，未触发申请）')
      } else {
        toast.warning(`预检未通过：${res.blockers.join(', ') || '候选 GPU 被阻断'}`)
      }
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '预检请求失败'),
  })

  const startMutation = useMutation({
    mutationFn: () => {
      if (!activeAccountId) throw new Error('请先在账号管理页面完成 Google OAuth 授权')
      return api.createTask(
        {
          account_id: activeAccountId,
          policy: draft.policy,
          template_id: draft.templateId,
        },
        generateIdempotencyKey(),
      )
    },
    onSuccess: () => {
      recordLastSubmitted({ ...draft, accountId: activeAccountId })
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks })
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard })
      toast.success('GPU 调度任务已提交')
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '启动调度失败'),
  })

  const pauseMutation = useMutation({
    mutationFn: (id: string) => api.pauseTask(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks })
      toast.info('调度任务已暂停（绝对截止时间保持不变）')
    },
  })

  const resumeMutation = useMutation({
    mutationFn: (id: string) => api.resumeTask(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks })
      toast.success('调度任务已恢复')
    },
  })

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.cancelTask(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks })
      toast.info('调度任务已取消')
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
  }
}
