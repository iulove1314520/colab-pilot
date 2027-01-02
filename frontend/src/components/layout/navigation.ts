import {
  ChartColumn,
  Cpu,
  History,
  Layers,
  LayoutDashboard,
  Rocket,
  Server,
  Settings,
  type LucideIcon,
} from 'lucide-react'

export type NavGroupId = 'workspace' | 'compute' | 'observe' | 'system'

export interface NavGroup {
  id: NavGroupId
  label: string
  placement: 'main' | 'footer'
}

export interface NavItem {
  path: string
  label: string
  shortLabel?: string
  icon: LucideIcon
  group: NavGroupId
}

export const NAV_GROUPS: NavGroup[] = [
  { id: 'workspace', label: '工作台', placement: 'main' },
  { id: 'compute', label: '算力调度', placement: 'main' },
  { id: 'observe', label: '观测分析', placement: 'main' },
  { id: 'system', label: '系统管理', placement: 'footer' },
]

export const NAV_ITEMS: NavItem[] = [
  { path: '/', label: '概览', icon: LayoutDashboard, group: 'workspace' },
  { path: '/scheduler', label: 'GPU 调度', shortLabel: '调度', icon: Cpu, group: 'compute' },
  { path: '/sessions', label: '运行实例', shortLabel: '实例', icon: Server, group: 'compute' },
  { path: '/deploy', label: '应用部署', shortLabel: '部署', icon: Rocket, group: 'compute' },
  { path: '/templates', label: '部署模板', shortLabel: '模板', icon: Layers, group: 'compute' },
  { path: '/history', label: '历史记录', shortLabel: '历史', icon: History, group: 'observe' },
  { path: '/analytics', label: '数据分析', shortLabel: '分析', icon: ChartColumn, group: 'observe' },
  { path: '/settings', label: '系统设置', icon: Settings, group: 'system' },
]

export const MOBILE_BAR_PATHS = ['/', '/scheduler', '/sessions', '/deploy'] as const

export const MOBILE_BAR_ITEMS: NavItem[] = MOBILE_BAR_PATHS.map((path) =>
  NAV_ITEMS.find((item) => item.path === path),
).filter((item): item is NavItem => Boolean(item))

export interface NavGroupWithItems extends NavGroup {
  items: NavItem[]
}

export function getNavGroupsWithItems(excludePaths?: readonly string[]): NavGroupWithItems[] {
  const excluded = excludePaths ? new Set(excludePaths) : null
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: NAV_ITEMS.filter(
      (item) => item.group === group.id && (!excluded || !excluded.has(item.path)),
    ),
  })).filter((group) => group.items.length > 0)
}

export const MAIN_NAV_GROUPS = getNavGroupsWithItems().filter((g) => g.placement === 'main')
export const FOOTER_NAV_GROUPS = getNavGroupsWithItems().filter((g) => g.placement === 'footer')

export function getPageTitle(pathname: string): string {
  if (pathname === '/account' || pathname === '/telegram') {
    return '系统设置'
  }
  const exact = NAV_ITEMS.find((n) => n.path === pathname)
  if (exact) return exact.label
  const prefix = NAV_ITEMS.find((n) => n.path !== '/' && pathname.startsWith(n.path))
  return prefix?.label ?? 'Colab Pilot'
}
