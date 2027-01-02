import { Activity, ArrowRight, Clock, Server, Zap } from 'lucide-react'
import { Link } from 'react-router'
import { MetricCard } from '@/components/ui/MetricCard'
import { InlineErrorBanner } from '@/components/ui/StateViews'
import { formatApiError, RATE_SOURCE_LABEL } from '@/lib/domainLabels'
import { formatCuRate, formatNumber } from '@/lib/utils'
import type { Account, RateSource } from '@/types/api'

interface DashboardKpiSectionProps {
  account: Account | null
  isAccountConnected: boolean
  balanceCu: number | null
  currentRate: number | null
  rateSource: RateSource
  estimatedHours: number | null
  activeSessionCount: number
  sessionsError: boolean
  sessionsErr: unknown
  sessionsFetching: boolean
  onRetrySessions: () => void
}

export function DashboardKpiSection({
  account,
  isAccountConnected,
  balanceCu,
  currentRate,
  rateSource,
  estimatedHours,
  activeSessionCount,
  sessionsError,
  sessionsErr,
  sessionsFetching,
  onRetrySessions,
}: DashboardKpiSectionProps) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <MetricCard
        accent
        label="剩余 CU"
        value={balanceCu !== null ? formatNumber(balanceCu, 2) : '不可用'}
        icon={<Zap className="h-4 w-4 text-accent-text" />}
        subtext={
          isAccountConnected && account ? (
            `账号 ${account.email ?? account.id}`
          ) : (
            <Link
              to="/account"
              className="inline-flex items-center gap-1 text-accent-text hover:underline"
            >
              连接 Google 账号
              <ArrowRight className="h-3 w-3" />
            </Link>
          )
        }
      />
      <MetricCard
        label="当前 CU/h"
        value={currentRate !== null ? formatCuRate(currentRate) : '不可用'}
        icon={<Activity className="h-4 w-4" />}
        subtext={`来源：${RATE_SOURCE_LABEL[rateSource]}`}
      />
      <MetricCard
        label="预计剩余时间"
        value={estimatedHours !== null ? `${formatNumber(estimatedHours, 1)} h` : '--'}
        icon={<Clock className="h-4 w-4" />}
        subtext="按账号当前总消耗速率估算"
      />
      <MetricCard
        label="运行实例数量"
        value={sessionsError ? '不可用' : activeSessionCount}
        icon={<Server className="h-4 w-4" />}
        subtext={
          sessionsError ? (
            <InlineErrorBanner
              title="实例列表加载失败"
              message={formatApiError(sessionsErr)}
              onRetry={onRetrySessions}
              isRetrying={sessionsFetching}
              className="mt-1 px-2.5 py-1.5"
            />
          ) : (
            <Link
              to="/sessions"
              className="inline-flex items-center gap-1 text-accent-text hover:underline"
            >
              管理运行实例
              <ArrowRight className="h-3 w-3" />
            </Link>
          )
        }
      />
    </div>
  )
}
