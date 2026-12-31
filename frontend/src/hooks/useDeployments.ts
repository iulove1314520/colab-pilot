import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { generateIdempotencyKey } from '@/api/client'
import { api, queryKeys } from '@/api/endpoints'
import type { DeployRequest, Deployment } from '@/types/api'
import { invalidateDeploymentState } from './invalidation'
import type { MutationOverrides, QueryOverrides } from './types'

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

export function useDeployments(options?: QueryOverrides) {
  return useQuery({
    ...deploymentsQueryOptions(),
    ...options,
  })
}

export function useLastDeployment(options?: QueryOverrides) {
  return useQuery({
    ...lastDeploymentQueryOptions(),
    ...options,
  })
}

export function useDeploymentLogs(
  id: string | undefined,
  options?: QueryOverrides & { limit?: number },
) {
  const { limit, ...queryOverrides } = options ?? {}
  return useQuery({
    ...deploymentLogsQueryOptions(id, limit),
    ...queryOverrides,
  })
}

export function useCreateDeployment(
  options?: MutationOverrides<Deployment, DeployRequest>,
) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (body: DeployRequest) => api.createDeployment(body),
    onSuccess: (...args) => {
      void invalidateDeploymentState(queryClient)
      onSuccess?.(...args)
    },
  })
}

export function useRedeploy(options?: MutationOverrides<Deployment, string>) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (id: string) => api.redeploy(id),
    onSuccess: (...args) => {
      void invalidateDeploymentState(queryClient)
      onSuccess?.(...args)
    },
  })
}

export function useCancelDeployment(options?: MutationOverrides<Deployment, string>) {
  const queryClient = useQueryClient()
  const { onSuccess, ...rest } = options ?? {}
  return useMutation({
    ...rest,
    mutationFn: (id: string) => api.cancelDeployment(id, generateIdempotencyKey()),
    onSuccess: (...args) => {
      void invalidateDeploymentState(queryClient, { includeSessions: true })
      onSuccess?.(...args)
    },
  })
}
