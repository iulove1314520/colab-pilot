import type { Account, Bucket, Dashboard, RateSource, Session } from '@/types/api'

const ACTIVE_SESSION_STATES = new Set(['active', 'unclaimed', 'verifying'])

export type DashboardChartPoint = {
  label: string
  cu: number | null
}

export interface DashboardRateMetrics {
  balanceCu: number | null
  currentRate: number | null
  rateSource: RateSource
  estimatedHours: number | null
}

export function filterActiveSessions(sessions: Session[] | undefined): Session[] {
  return (sessions ?? []).filter((s) => ACTIVE_SESSION_STATES.has(s.status))
}

function isPilotManagedActive(session: Session | null | undefined): boolean {
  if (!session || session.ownership !== 'pilot') return false
  return session.status === 'active' || session.status === 'unclaimed'
}

export function checkHasActivePilotSession(
  activeSessions: Session[],
  dashboardSession: Session | null,
): boolean {
  return activeSessions.some(isPilotManagedActive) || isPilotManagedActive(dashboardSession)
}

export function deriveDashboardRateMetrics(
  account: Account | null,
  primarySession: Session | null,
): DashboardRateMetrics {
  const balanceCu = account?.balance_cu ?? null
  const currentRate =
    account?.rate.cu_per_hour ?? primarySession?.rate.cu_per_hour ?? null
  const accountRateSource = account?.rate.source
  const rateSource: RateSource =
    accountRateSource && accountRateSource !== 'unavailable'
      ? accountRateSource
      : (primarySession?.rate.source ?? 'unavailable')

  const estimatedHours =
    balanceCu !== null && currentRate !== null && currentRate > 0
      ? balanceCu / currentRate
      : null

  return { balanceCu, currentRate, rateSource, estimatedHours }
}

export function deriveDashboardChartData(
  items: Bucket[] | undefined,
): DashboardChartPoint[] {
  return (items ?? []).map((b) => ({
    label: b.key.slice(5),
    cu: b.measured_cu ?? b.estimated_cu,
  }))
}

export function deriveDashboardViewState(
  dashboard: Dashboard,
  sessions: Session[] | undefined,
) {
  const { health, account, task, session } = dashboard
  const isAccountConnected = account?.status === 'connected'
  const activeSessions = filterActiveSessions(sessions)
  const primarySession = session ?? activeSessions[0] ?? null
  const hasActivePilotSession = checkHasActivePilotSession(activeSessions, session)
  const rateMetrics = deriveDashboardRateMetrics(account, primarySession)
  const staleUpdatedAt = account?.sampled_at ?? primarySession?.metrics.sampled_at

  return {
    health,
    account,
    task,
    isAccountConnected,
    activeSessions,
    primarySession,
    hasActivePilotSession,
    staleUpdatedAt,
    ...rateMetrics,
  }
}
