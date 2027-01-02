import { openapiRequest } from './client'
import type {
  AdjustWaitRequest,
  AttemptRecord,
  AutoSchedule,
  AutoScheduleInput,
  ExtendRequest,
  Log,
  Metrics,
  Page,
  Preflight,
  ScheduleRequest,
  Session,
  Task,
} from '@/types/api'

export const schedulerApi = {
  getAutoSchedule(): Promise<AutoSchedule> {
    return openapiRequest('get', '/api/v1/scheduler/schedule')
  },

  updateAutoSchedule(body: AutoScheduleInput, idempotencyKey?: string): Promise<AutoSchedule> {
    return openapiRequest('put', '/api/v1/scheduler/schedule', {
      body,
      idempotencyKey,
    })
  },

  getTasks(limit = 20, offset = 0): Promise<Page<Task>> {
    return openapiRequest('get', '/api/v1/scheduler/tasks', { query: { limit, offset } })
  },

  getTaskLogs(id: string, limit = 100): Promise<Page<Log>> {
    return openapiRequest('get', '/api/v1/scheduler/tasks/{id}/logs', {
      params: { id },
      query: { limit },
    })
  },

  createTask(body: ScheduleRequest, idempotencyKey?: string): Promise<Task> {
    return openapiRequest('post', '/api/v1/scheduler/tasks', {
      body,
      idempotencyKey,
    })
  },

  /**
   * Read-only preflight check. Must use a separate Idempotency-Key from task submission.
   * Never creates a task or reserves a GPU.
   */
  preflightScheduler(body: ScheduleRequest, idempotencyKey?: string): Promise<Preflight> {
    return openapiRequest('post', '/api/v1/scheduler/preflight', {
      body,
      idempotencyKey,
    })
  },

  getTaskAttempts(id: string, limit = 20, offset = 0): Promise<Page<AttemptRecord>> {
    return openapiRequest('get', '/api/v1/scheduler/tasks/{id}/attempts', {
      params: { id },
      query: { limit, offset },
    })
  },

  pauseTask(id: string): Promise<Task> {
    return openapiRequest('post', '/api/v1/scheduler/tasks/{id}/pause', {
      params: { id },
    })
  },

  resumeTask(id: string): Promise<Task> {
    return openapiRequest('post', '/api/v1/scheduler/tasks/{id}/resume', {
      params: { id },
    })
  },

  cancelTask(id: string): Promise<Task> {
    return openapiRequest('post', '/api/v1/scheduler/tasks/{id}/cancel', {
      params: { id },
    })
  },

  adjustTaskWait(
    id: string,
    body: AdjustWaitRequest,
    idempotencyKey?: string,
  ): Promise<Task> {
    return openapiRequest('post', '/api/v1/scheduler/tasks/{id}/adjust-wait', {
      params: { id },
      body,
      idempotencyKey,
    })
  },

  getSessions(limit = 20, offset = 0): Promise<Page<Session>> {
    return openapiRequest('get', '/api/v1/sessions', { query: { limit, offset } })
  },

  getSessionMetrics(id: string): Promise<Metrics> {
    return openapiRequest('get', '/api/v1/sessions/{id}/metrics', {
      params: { id },
    })
  },

  getSessionLogs(id: string, limit = 100): Promise<Page<Log>> {
    return openapiRequest('get', '/api/v1/sessions/{id}/logs', {
      params: { id },
      query: { limit },
    })
  },

  claimSession(id: string): Promise<Session> {
    return openapiRequest('post', '/api/v1/sessions/{id}/claim', {
      params: { id },
    })
  },

  extendSession(id: string, body: ExtendRequest): Promise<Session> {
    return openapiRequest('post', '/api/v1/sessions/{id}/extend', {
      params: { id },
      body,
    })
  },

  stopSession(id: string): Promise<Session> {
    return openapiRequest('post', '/api/v1/sessions/{id}/stop', {
      params: { id },
    })
  },
}
