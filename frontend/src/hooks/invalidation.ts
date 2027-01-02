import type { QueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/api/endpoints'

export async function invalidateTaskState(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.tasks }),
    queryClient.invalidateQueries({ queryKey: queryKeys.taskAttemptsAll }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
  ])
}

export async function invalidateAutoScheduleState(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.autoSchedule }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tasks }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
  ])
}

export async function invalidateSessionState(
  queryClient: QueryClient,
  options?: { includeDeployments?: boolean },
): Promise<void> {
  const tasks: Array<Promise<void>> = [
    queryClient.invalidateQueries({ queryKey: queryKeys.sessions }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
    queryClient.invalidateQueries({ queryKey: queryKeys.historyAll }),
  ]
  if (options?.includeDeployments) {
    tasks.push(
      queryClient.invalidateQueries({ queryKey: queryKeys.deployments }),
      queryClient.invalidateQueries({ queryKey: queryKeys.lastDeployment }),
    )
  }
  await Promise.all(tasks)
}

export async function invalidateDeploymentState(
  queryClient: QueryClient,
  options?: { includeSessions?: boolean; includeList?: boolean },
): Promise<void> {
  const tasks: Array<Promise<void>> = [
    queryClient.invalidateQueries({ queryKey: queryKeys.lastDeployment }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
  ]
  if (options?.includeList !== false) {
    tasks.push(queryClient.invalidateQueries({ queryKey: queryKeys.deployments }))
  }
  if (options?.includeSessions) {
    tasks.push(queryClient.invalidateQueries({ queryKey: queryKeys.sessions }))
  }
  await Promise.all(tasks)
}

export async function invalidateAccountState(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.accounts }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
  ])
}

export async function invalidateTemplateState(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.templates }),
    queryClient.invalidateQueries({ queryKey: queryKeys.templatePlanAll }),
  ])
}

export async function invalidateSettingsState(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: queryKeys.settings })
}

export async function invalidatePasskeys(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: queryKeys.passkeys })
}
