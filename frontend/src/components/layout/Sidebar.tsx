import { NavLink } from 'react-router'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Tooltip } from '@/components/ui/Tooltip'
import { useAccounts, useDashboard } from '@/hooks'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/uiStore'
import type { TaskState } from '@/types/api'
import {
  FOOTER_NAV_GROUPS,
  MAIN_NAV_GROUPS,
  type NavGroupWithItems,
  type NavItem,
} from './navigation'

const ACTIVE_TASK_STATES = new Set<TaskState>([
  'queued',
  'requesting',
  'waiting',
  'paused',
  'reconciling',
])

const RUNNING_TASK_STATES = new Set<TaskState>(['queued', 'requesting', 'waiting', 'reconciling'])

interface SidebarIndicator {
  kind: 'dot' | 'count'
  tone: 'active' | 'warn' | 'neutral'
  pulse?: boolean
  count?: number
  label: string
}

function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" className="h-6 w-6 shrink-0" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="var(--bg-elevated)" stroke="var(--border-default)" />
      <path
        d="M9.5 11.25C9.5 10.28 10.28 9.5 11.25 9.5H17.5C18.47 9.5 19.25 10.28 19.25 11.25V13H13V19H19.25V20.75C19.25 21.72 18.47 22.5 17.5 22.5H11.25C10.28 22.5 9.5 21.72 9.5 20.75V11.25Z"
        fill="var(--text-primary)"
      />
      <rect x="17" y="14.5" width="5.5" height="3" rx="0.75" fill="var(--accent)" />
      <circle cx="21" cy="11.25" r="1.25" fill="var(--accent)" />
    </svg>
  )
}

function SidebarIndicatorBadge({ indicator }: { indicator: SidebarIndicator }) {
  if (indicator.kind === 'count') {
    const hasCount = (indicator.count ?? 0) > 0
    return (
      <span
        aria-label={indicator.label}
        title={indicator.label}
        className={cn(
          'mono-num ml-auto rounded-xs border px-1.5 py-0.5 text-caption leading-none',
          hasCount
            ? 'border-accent-border/45 bg-accent-muted text-accent-text font-medium'
            : 'border-border-subtle bg-bg-subtle text-text-tertiary',
        )}
      >
        {indicator.count}
      </span>
    )
  }

  return (
    <span
      aria-label={indicator.label}
      title={indicator.label}
      className={cn(
        'ml-auto h-2 w-2 shrink-0 rounded-full',
        indicator.tone === 'active' && 'bg-status-active',
        indicator.tone === 'warn' && 'bg-status-warn',
        indicator.tone === 'neutral' && 'bg-status-neutral',
        indicator.pulse && 'animate-pulse',
      )}
    />
  )
}

function CollapsedCornerDot({ indicator }: { indicator: SidebarIndicator }) {
  if (indicator.kind === 'count' && (indicator.count ?? 0) === 0) {
    return null
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        'absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full',
        indicator.tone === 'warn' ? 'bg-status-warn' : 'bg-status-active',
        indicator.pulse && 'animate-pulse',
      )}
    />
  )
}

function SidebarLink({
  item,
  collapsed,
  indicator,
}: {
  item: NavItem
  collapsed: boolean
  indicator?: SidebarIndicator
}) {
  const Icon = item.icon
  const tooltipText =
    collapsed && indicator ? `${item.label} · ${indicator.label}` : collapsed ? item.label : undefined

  return (
    <Tooltip content={tooltipText} side="right">
      <NavLink
        to={item.path}
        end={item.path === '/'}
        aria-label={collapsed ? item.label : undefined}
        title={collapsed ? item.label : undefined}
        className={({ isActive }) =>
          cn(
            'group relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-body-sm font-medium transition-colors',
            collapsed && 'justify-center px-0',
            isActive
              ? 'bg-accent-muted text-text-primary'
              : 'text-text-secondary hover:bg-bg-subtle hover:text-text-primary',
          )
        }
      >
        {({ isActive }) => (
          <>
            <Icon
              className={cn(
                'h-4 w-4 shrink-0 transition-colors',
                isActive ? 'text-accent-text' : 'text-text-tertiary group-hover:text-text-secondary',
              )}
              aria-hidden="true"
            />
            {!collapsed ? <span className="truncate">{item.label}</span> : null}
            {!collapsed && indicator ? <SidebarIndicatorBadge indicator={indicator} /> : null}
            {collapsed && indicator ? <CollapsedCornerDot indicator={indicator} /> : null}
          </>
        )}
      </NavLink>
    </Tooltip>
  )
}

function SidebarGroupSection({
  group,
  collapsed,
  indicators,
}: {
  group: NavGroupWithItems
  collapsed: boolean
  indicators: Record<string, SidebarIndicator | undefined>
}) {
  return (
    <div className="space-y-0.5">
      {!collapsed ? (
        <div className="px-2.5 pb-1 text-caption font-medium tracking-wide text-text-tertiary">
          {group.label}
        </div>
      ) : null}
      {group.items.map((item) => (
        <SidebarLink
          key={item.path}
          item={item}
          collapsed={collapsed}
          indicator={indicators[item.path]}
        />
      ))}
    </div>
  )
}

const ACTIVE_SESSION_STATES = new Set(['active', 'unclaimed', 'verifying'])

function getSchedulerIndicator(
  dashboard: ReturnType<typeof useDashboard>['data'],
): SidebarIndicator | undefined {
  const task = dashboard?.task
  if (!task || !ACTIVE_TASK_STATES.has(task.status)) return undefined
  const isRunning = RUNNING_TASK_STATES.has(task.status)
  return {
    kind: 'dot',
    tone: isRunning ? 'active' : 'warn',
    pulse: isRunning,
    label: isRunning ? '调度任务运行中' : '调度任务已暂停',
  }
}

function getSessionsIndicator(
  dashboard: ReturnType<typeof useDashboard>['data'],
): SidebarIndicator | undefined {
  if (!dashboard) return undefined
  const hasActive = Boolean(dashboard.session && ACTIVE_SESSION_STATES.has(dashboard.session.status))
  const count = Math.max(hasActive ? 1 : 0, dashboard.account?.assignment_count ?? 0)
  return {
    kind: 'count',
    tone: count > 0 ? 'active' : 'neutral',
    count,
    label: `${count} 个运行中实例`,
  }
}

function getSettingsIndicator(
  accountsPage: ReturnType<typeof useAccounts>['data'],
): SidebarIndicator | undefined {
  const accounts = accountsPage?.items
  if (accounts === undefined) return undefined
  const hasConnected = accounts.some((account) => account.status === 'connected')
  if (hasConnected) return undefined
  return {
    kind: 'dot',
    tone: 'warn',
    label: 'Google 账号未连接或已过期',
  }
}

function buildSidebarIndicators(
  dashboard: ReturnType<typeof useDashboard>['data'],
  accountsPage: ReturnType<typeof useAccounts>['data'],
): Record<string, SidebarIndicator | undefined> {
  return {
    '/scheduler': getSchedulerIndicator(dashboard),
    '/sessions': getSessionsIndicator(dashboard),
    '/settings': getSettingsIndicator(accountsPage),
  }
}

export function Sidebar() {
  const collapsed = useUiStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)

  const { data: dashboard } = useDashboard()
  const { data: accountsPage } = useAccounts()
  const indicators = buildSidebarIndicators(dashboard, accountsPage)

  return (
    <aside
      aria-label="主导航栏"
      className={cn(
        'sticky top-0 hidden h-dvh overflow-hidden lg:flex lg:flex-col lg:shrink-0 border-r border-border-subtle bg-bg-surface transition-[width] duration-200',
        collapsed ? 'w-[60px]' : 'w-[228px]',
      )}
    >
      <div
        className={cn(
          'flex h-13 shrink-0 items-center border-b border-border-subtle px-3',
          collapsed ? 'justify-center' : 'justify-between',
        )}
      >
        {collapsed ? (
          <Tooltip content="展开导航栏" side="right">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="展开导航栏"
              className="flex h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:bg-bg-subtle hover:text-text-primary cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </Tooltip>
        ) : (
          <>
            <div className="flex items-center gap-2.5 overflow-hidden">
              <BrandMark />
              <span className="truncate text-sm font-semibold tracking-[-0.02em] text-text-primary">
                Colab Pilot
              </span>
            </div>
            <Tooltip content="收起导航栏" side="right">
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="收起导航栏"
                className="rounded-md p-1 text-text-tertiary hover:bg-bg-subtle hover:text-text-primary cursor-pointer"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </Tooltip>
          </>
        )}
      </div>

      <nav className="flex min-h-0 flex-1 flex-col">
        <div
          className={cn(
            'min-h-0 flex-1 overflow-y-auto px-2.5 py-3',
            collapsed ? 'space-y-1.5' : 'space-y-4',
          )}
        >
          {MAIN_NAV_GROUPS.map((group) => (
            <SidebarGroupSection
              key={group.id}
              group={group}
              collapsed={collapsed}
              indicators={indicators}
            />
          ))}
        </div>

        <div className="shrink-0 border-t border-border-subtle px-2.5 py-3">
          {FOOTER_NAV_GROUPS.map((group) => (
            <SidebarGroupSection
              key={group.id}
              group={group}
              collapsed={collapsed}
              indicators={indicators}
            />
          ))}
        </div>
      </nav>
    </aside>
  )
}
