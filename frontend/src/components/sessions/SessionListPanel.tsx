import { SessionDeadlineCountdown } from '@/components/sessions/SessionTelemetryBanners'
import { Badge } from '@/components/ui/Badge'
import { Panel, PanelHeader } from '@/components/ui/Card'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from '@/components/ui/DataTable'
import {
  RATE_SOURCE_LABEL,
  SESSION_OWNERSHIP_BADGE,
  SESSION_STATE_BADGE,
} from '@/lib/domainLabels'
import {
  cn,
  formatCu,
  formatCuRate,
  formatDurationSeconds,
} from '@/lib/utils'
import type { Session } from '@/types/api'

interface SessionListPanelProps {
  sessions: Session[]
  activeSessionId: string | null
  onSelectSession: (id: string) => void
}

export function SessionListPanel({
  sessions,
  activeSessionId,
  onSelectSession,
}: SessionListPanelProps) {
  return (
    <Panel>
      <PanelHeader
        title={`运行实例 (${sessions.length})`}
        description="仅托管实例支持接管、延长与停止；外部及归属未知实例严格只读"
      />

      <DataTable wrapperClassName="hidden md:block">
        <DataTableHeader>
          <tr>
            <DataTableHead>实例 ID</DataTableHead>
            <DataTableHead>归属</DataTableHead>
            <DataTableHead>GPU</DataTableHead>
            <DataTableHead>状态</DataTableHead>
            <DataTableHead>区域</DataTableHead>
            <DataTableHead align="right">运行时间</DataTableHead>
            <DataTableHead align="right">消耗速率</DataTableHead>
            <DataTableHead align="right">估算消费</DataTableHead>
            <DataTableHead align="right">截止倒计时</DataTableHead>
          </tr>
        </DataTableHeader>
        <DataTableBody>
          {sessions.map((session) => {
            const isSelected = activeSessionId === session.id
            return (
              <DataTableRow
                key={session.id}
                selected={isSelected}
                interactive
                onClick={() => onSelectSession(session.id)}
              >
                <DataTableCell mono className="font-medium text-text-primary">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelectSession(session.id)
                    }}
                    className="w-full cursor-pointer text-left font-medium text-text-primary hover:underline"
                  >
                    {session.id}
                  </button>
                </DataTableCell>
                <DataTableCell>
                  <Badge tone={SESSION_OWNERSHIP_BADGE[session.ownership].tone}>
                    {SESSION_OWNERSHIP_BADGE[session.ownership].label}
                  </Badge>
                </DataTableCell>
                <DataTableCell className="text-text-secondary">
                  {session.gpu ?? '未知'}
                </DataTableCell>
                <DataTableCell>
                  <Badge tone={SESSION_STATE_BADGE[session.status].tone} dot>
                    {SESSION_STATE_BADGE[session.status].label}
                  </Badge>
                </DataTableCell>
                <DataTableCell mono className="text-text-tertiary">
                  {session.region ?? '未知'}
                </DataTableCell>
                <DataTableCell mono align="right" className="text-text-secondary">
                  {session.uptime_seconds !== null
                    ? formatDurationSeconds(session.uptime_seconds)
                    : '不可用'}
                </DataTableCell>
                <DataTableCell mono align="right" className="text-text-secondary">
                  {session.rate.cu_per_hour !== null
                    ? `${formatCuRate(session.rate.cu_per_hour)} (${RATE_SOURCE_LABEL[session.rate.source]})`
                    : '不可用'}
                </DataTableCell>
                <DataTableCell mono align="right" className="text-text-primary">
                  {session.estimated_cu !== null ? formatCu(session.estimated_cu) : '不可用'}
                </DataTableCell>
                <DataTableCell mono align="right" className="text-accent-text">
                  <SessionDeadlineCountdown
                    claimBy={session.claim_by}
                    stopAt={session.stop_at}
                  />
                </DataTableCell>
              </DataTableRow>
            )
          })}
        </DataTableBody>
      </DataTable>

      {/* Mobile Cards */}
      <div className="divide-y divide-border-subtle md:hidden">
        {sessions.map((session) => {
          const isSelected = activeSessionId === session.id
          return (
            <button
              key={session.id}
              type="button"
              onClick={() => onSelectSession(session.id)}
              className={cn(
                'w-full px-4 py-3 text-left text-xs transition-colors',
                isSelected ? 'bg-accent-muted/35' : 'hover:bg-bg-subtle/40',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="mono-num min-w-0 truncate font-semibold text-text-primary">
                  {session.id}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge tone={SESSION_OWNERSHIP_BADGE[session.ownership].tone}>
                    {SESSION_OWNERSHIP_BADGE[session.ownership].label}
                  </Badge>
                  <Badge tone="neutral">{session.gpu ?? '未知'}</Badge>
                </div>
              </div>
              <div className="mono-num mt-1.5 flex items-center justify-between text-text-secondary">
                <span>{session.region ?? '未知区域'}</span>
                <span>
                  {session.rate.cu_per_hour !== null
                    ? formatCuRate(session.rate.cu_per_hour)
                    : '费率不可用'}
                </span>
              </div>
              <div className="mono-num mt-1 flex items-center justify-between text-caption text-text-tertiary">
                <span>状态：{SESSION_STATE_BADGE[session.status].label}</span>
                <span className="text-accent-text">
                  <SessionDeadlineCountdown
                    claimBy={session.claim_by}
                    stopAt={session.stop_at}
                  />
                </span>
              </div>
            </button>
          )
        })}
      </div>
    </Panel>
  )
}
