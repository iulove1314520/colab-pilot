import { queryOptions, useQuery } from '@tanstack/react-query'
import { generateIdempotencyKey } from '@/api/client'
import { api, queryKeys } from '@/api/endpoints'
import type { DeployRequest, Deployment, Page } from '@/types/api'
import { invalidateDeploymentState } from './invalidation'
import {
  resolveConditionalRefetchInterval,
  useWsAwareRefetchInterval,
  type RefetchWhen,
} from './polling'
import type { MutationOverrides, QueryOverrides } from './types'
import { useInvalidatingMutation } from './useInvalidatingMutation'

export const DEPLOYMENT_POLL_INTERVAL_MS = 4_000

export function deploymentsQueryOptions(limit = 20, offset = 0) {
  return queryOptions({
    queryKey: queryKeys.deployments,
    queryFn: () => api.getDeployments(limit, offset),
    refetchInterval: DEPLOYMENT_POLL_INTERVAL_MS,
  })
}

export function lastDeploymentQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.lastDeployment,
    queryFn: () => api.getLastDeployment(),
    refetchInterval: DEPLOYMENT_POLL_INTERVAL_MS,
  })
}

export function deploymentLogsQueryOptions(id: string | undefined, limit = 100) {
  return queryOptions({
    queryKey: queryKeys.deploymentLogs(id ?? 'none'),
    queryFn: () => api.getDeploymentLogs(id!, limit),
    enabled: Boolean(id),
    refetchInterval: DEPLOYMENT_POLL_INTERVAL_MS,
  })
}

export function useDeployments(
  options?: QueryOverrides & { refetchWhen?: RefetchWhen<Page<Deployment>> },
) {
  const { refetchWhen, ...queryOverrides } = options ?? {}
  const baseInterval = useWsAwareRefetchInterval(
    DEPLOYMENT_POLL_INTERVAL_MS,
    queryOverrides.refetchInterval,
  )
  return useQuery({
    ...deploymentsQueryOptions(),
    ...queryOverrides,
    refetchInterval: resolveConditionalRefetchInterval(baseInterval, refetchWhen),
  })
}

export function useLastDeployment(
  options?: QueryOverrides & { refetchWhen?: RefetchWhen<Deployment | null> },
) {
  const { refetchWhen, ...queryOverrides } = options ?? {}
  const baseInterval = useWsAwareRefetchInterval(
    DEPLOYMENT_POLL_INTERVAL_MS,
    queryOverrides.refetchInterval,
  )
  return useQuery({
    ...lastDeploymentQueryOptions(),
    ...queryOverrides,
    refetchInterval: resolveConditionalRefetchInterval(baseInterval, refetchWhen),
  })
}

export function useDeploymentLogs(
  id: string | undefined,
  options?: QueryOverrides & { limit?: number },
) {
  const { limit, ...queryOverrides } = options ?? {}
  const refetchInterval = useWsAwareRefetchInterval(
    DEPLOYMENT_POLL_INTERVAL_MS,
    queryOverrides.refetchInterval,
  )
  return useQuery({
    ...deploymentLogsQueryOptions(id, limit),
    ...queryOverrides,
    refetchInterval,
  })
}

export function useCreateDeployment(
  options?: MutationOverrides<Deployment, DeployRequest>,
) {
  return useInvalidatingMutation(
    (body: DeployRequest) => api.createDeployment(body),
    (queryClient) => invalidateDeploymentState(queryClient),
    options,
  )
}

export type RedeployVariables = string | { id: string; session_id?: string }

export function useRedeploy(options?: MutationOverrides<Deployment, RedeployVariables>) {
  return useInvalidatingMutation(
    (vars: RedeployVariables) => {
      if (typeof vars === 'string') {
        return api.redeploy(vars)
      }
      return api.redeploy(
        vars.id,
        vars.session_id ? { session_id: vars.session_id } : undefined,
      )
    },
    (queryClient) => invalidateDeploymentState(queryClient),
    options,
  )
}

export function useCancelDeployment(options?: MutationOverrides<Deployment, string>) {
  return useInvalidatingMutation(
    (id: string) => api.cancelDeployment(id, generateIdempotencyKey()),
    (queryClient) => invalidateDeploymentState(queryClient, { includeSessions: true }),
    options,
  )
}
