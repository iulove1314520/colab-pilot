import { ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { formatErrorCode, PREFLIGHT_PROVIDER_LABEL, RATE_SOURCE_LABEL } from '@/lib/domainLabels'
import {
  formatCu,
  formatCuRate,
  formatDateTime,
  formatDurationSeconds,
  formatNumber,
} from '@/lib/utils'
import type { Preflight } from '@/types/api'

interface PreflightResultCardProps {
  result: Preflight
}

export function PreflightResultCard({ result }: PreflightResultCardProps) {
  return (
    <div className="rounded-md border border-border-default bg-bg-inset p-3 text-xs space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-text-primary">
          <ShieldCheck className="h-3.5 w-3.5 text-accent-text" />
          <span>预检结果（{PREFLIGHT_PROVIDER_LABEL[result.provider]}）</span>
        </div>
        <Badge tone={result.allowed ? 'active' : 'danger'}>
          {result.allowed ? '允许提交' : '已阻断'}
        </Badge>
      </div>

      {result.blockers.length > 0 ? (
        <div className="rounded border border-status-danger/30 bg-status-danger-bg px-2.5 py-1.5 text-status-danger">
          阻断原因：{result.blockers.map((code) => formatErrorCode(code)).join('、')}
        </div>
      ) : null}

      {result.retry_at ? (
        <div className="rounded border border-status-warn/30 bg-status-warn-bg px-2.5 py-1.5 text-status-warn">
          限流最早重试时间：
          <span className="mono-num ml-1">{formatDateTime(result.retry_at)}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2 text-caption">
        <div>
          <span className="block text-text-tertiary">余额</span>
          <span className="mono-num text-text-primary">
            {result.balance_cu !== null ? formatCu(result.balance_cu) : '不可用'}
          </span>
        </div>
        <div>
          <span className="block text-text-tertiary">保留 / 可用预算</span>
          <span className="mono-num text-text-primary">
            {formatNumber(result.reserve_cu, 0)} /{' '}
            {result.budget_cu !== null ? formatCu(result.budget_cu) : '不可用'}
          </span>
        </div>
        <div>
          <span className="block text-text-tertiary">时长 / 接管</span>
          <span className="mono-num text-text-secondary">
            {result.run_minutes}m / {result.claim_minutes}m
          </span>
        </div>
      </div>

      <div className="divide-y divide-border-subtle rounded border border-border-subtle">
        {result.candidates.map((cand) => (
          <div
            key={cand.gpu}
            className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 text-caption"
          >
            <div className="flex items-center gap-1.5">
              <span className="mono-num font-semibold text-text-primary">{cand.gpu}</span>
              <span className="mono-num text-text-tertiary">
                {cand.rate.cu_per_hour !== null
                  ? `${formatCuRate(cand.rate.cu_per_hour)} (${RATE_SOURCE_LABEL[cand.rate.source]})`
                  : '费率不可用'}
              </span>
            </div>
            <div className="mono-num text-text-secondary">
              {cand.blockers.length > 0 ? (
                <span className="text-status-danger">
                  阻断：{cand.blockers.map((code) => formatErrorCode(code)).join('、')}
                </span>
              ) : (
                <span>
                  可运行{' '}
                  {cand.affordable_seconds !== null
                    ? formatDurationSeconds(cand.affordable_seconds)
                    : '不可用'}{' '}
                  · 预计{' '}
                  {cand.projected_cu !== null ? formatCu(cand.projected_cu) : '不可用'}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
