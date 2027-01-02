import { keepPreviousData, queryOptions, useMutation, useQuery } from '@tanstack/react-query'
import { generateIdempotencyKey } from '@/api/client'
import { api, queryKeys } from '@/api/endpoints'
import type {
  AdjustWaitRequest,
  AutoSchedule,
  AutoScheduleInput,
  Page,
  Preflight,
  ScheduleRequest,
  Task,
} from '@/types/api'
import { invalidateAutoScheduleState, invalidateTaskState } from './invalidation'
import type { RefetchWhen } from './polling'
import type { MutationOverrides, QueryOverrides } from './types'
import { useInvalidatingMutation } from './useInvalidatingMutation'
import { useWsAwareQuery } from './useWsAwareQuery'

export const SCHEDULER_POLL_INTERVAL_MS = 4_000

export function gpusQueryOptions(accountId?: string) {
  return queryOptions({
    queryKey: queryKeys.gpus(accountId),
    queryFn: () => api.getGpus(accountId),
    placeholderData: keepPreviousData,
  })
}

export function tasksQueryOptions(limit = 10, offset = 0) {
  return queryOptions({
    queryKey: queryKeys.tasks,
    queryFn: () => api.getTasks(limit, offset),
    refetchInterval: SCHEDULER_POLL_INTERVAL_MS,
  })
}

export function taskLogsQueryOptions(id: string | undefined, limit = 100) {
  return queryOptions({
    queryKey: queryKeys.taskLogs(id ?? 'none'),
    queryFn: () => api.getTaskLogs(id!, limit),
    enabled: Boolean(id),
    refetchInterval: SCHEDULER_POLL_INTERVAL_MS,
  })
}

export function taskAttemptsQueryOptions(
  id: string | undefined,
  limit = 20,
  offset = 0,
) {
  return queryOptions({
    queryKey: queryKeys.taskAttempts(id ?? 'none', limit, offset),
    queryFn: () => api.getTaskAttempts(id!, limit, offset),
    enabled: Boolean(id),
    refetchInterval: SCHEDULER_POLL_INTERVAL_MS,
  })
}

export function autoScheduleQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.autoSchedule,
    queryFn: () => api.getAutoSchedule(),
  })
}

export function useGpus(accountId?: string, options?: QueryOverrides) {
  return useQuery({
    ...gpusQueryOptions(accountId),
    ...options,
  })
}

export function useTasks(
  params?: { limit?: number; offset?: number },
  options?: QueryOverrides & { refetchWhen?: RefetchWhen<Page<Task>> },
) {
  return useWsAwareQuery(
    tasksQueryOptions(params?.limit, params?.offset),
    SCHEDULER_POLL_INTERVAL_MS,
    options,
  )
}

export function useTaskLogs(
  id: string | undefined,
  options?: QueryOverrides & { limit?: number },
) {
  const { limit, ...queryOverrides } = options ?? {}
  return useWsAwareQuery(
    taskLogsQueryOptions(id, limit),
    SCHEDULER_POLL_INTERVAL_MS,
    queryOverrides,
  )
}

export function useTaskAttempts(
  id: string | undefined,
  params?: { limit?: number; offset?: number },
  options?: QueryOverrides,
) {
  return useWsAwareQuery(
    taskAttemptsQueryOptions(id, params?.limit, params?.offset),
    SCHEDULER_POLL_INTERVAL_MS,
    options,
  )
}

export function useAutoSchedule(options?: QueryOverrides) {
  return useQuery({
    ...autoScheduleQueryOptions(),
    ...options,
  })
}

export function useUpdateAutoSchedule(
  options?: MutationOverrides<AutoSchedule, AutoScheduleInput>,
) {
  return useInvalidatingMutation(
    (body: AutoScheduleInput) => api.updateAutoSchedule(body, generateIdempotencyKey()),
    (queryClient, updated) => {
      queryClient.setQueryData(queryKeys.autoSchedule, updated)
      void invalidateAutoScheduleState(queryClient)
    },
    options,
  )
}

/**
 * Read-only preflight check. Generates its own Idempotency-Key separate from task submission.
 */
export function usePreflightScheduler(
  options?: MutationOverrides<Preflight, ScheduleRequest>,
) {
  return useMutation({
    ...options,
    mutationFn: (body: ScheduleRequest) =>
      api.preflightScheduler(body, generateIdempotencyKey()),
  })
}

export function useCreateTask(options?: MutationOverrides<Task, ScheduleRequest>) {
  return useInvalidatingMutation(
    (body: ScheduleRequest) => api.createTask(body, generateIdempotencyKey()),
    (queryClient) => invalidateTaskState(queryClient),
    options,
  )
}

export function usePauseTask(options?: MutationOverrides<Task, string>) {
  return useInvalidatingMutation(
    (id: string) => api.pauseTask(id),
    (queryClient) => invalidateTaskState(queryClient),
    options,
  )
}

export function useResumeTask(options?: MutationOverrides<Task, string>) {
  return useInvalidatingMutation(
    (id: string) => api.resumeTask(id),
    (queryClient) => invalidateTaskState(queryClient),
    options,
  )
}

export function useCancelTask(options?: MutationOverrides<Task, string>) {
  return useInvalidatingMutation(
    (id: string) => api.cancelTask(id),
    (queryClient) => invalidateTaskState(queryClient),
    options,
  )
}

export function useAdjustTaskWait(
  options?: MutationOverrides<Task, { id: string; body: AdjustWaitRequest }>,
) {
  return useInvalidatingMutation(
    ({ id, body }: { id: string; body: AdjustWaitRequest }) =>
      api.adjustTaskWait(id, body, generateIdempotencyKey()),
    (queryClient, updated) => {
      queryClient.setQueryData<Page<Task>>(queryKeys.tasks, (prev) => {
        if (!prev) return prev
        return {
          ...prev,
          items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
        }
      })
      void invalidateTaskState(queryClient)
    },
    options,
  )
}
