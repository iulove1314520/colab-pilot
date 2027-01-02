import { NavLink } from 'react-router'
import { Ellipsis } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Drawer, DrawerContent } from '@/components/ui/Drawer'
import { useHealth } from '@/hooks'
import { HEALTH_PROVIDER_BADGE } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/uiStore'
import {
  getNavGroupsWithItems,
  MOBILE_BAR_ITEMS,
  MOBILE_BAR_PATHS,
  type NavItem,
} from './navigation'

const MOBILE_DRAWER_GROUPS = getNavGroupsWithItems(MOBILE_BAR_PATHS)

function MobileDrawerLink({ item, onSelect }: { item: NavItem; onSelect: () => void }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.path}
      end={item.path === '/'}
      onClick={onSelect}
      className={({ isActive }) =>
        cn(
          'flex min-h-[42px] items-center gap-3 rounded-md px-3 text-sm font-medium',
          isActive
            ? 'bg-accent-muted text-text-primary'
            : 'text-text-secondary hover:bg-bg-subtle hover:text-text-primary',
        )
      }
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{item.label}</span>
    </NavLink>
  )
}

export function MobileBottomNav() {
  const setDrawerOpen = useUiStore((s) => s.setMobileDrawerOpen)

  return (
    <nav
      aria-label="移动端底部导航"
      className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-bg-surface/95 backdrop-blur-xs lg:hidden"
    >
      <div className="grid grid-cols-5">
        {MOBILE_BAR_ITEMS.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.path === '/'}
              className={({ isActive }) =>
                cn(
                  'flex min-h-[54px] flex-col items-center justify-center gap-1 text-micro font-medium transition-colors',
                  isActive ? 'text-accent-text' : 'text-text-tertiary',
                )
              }
            >
              <Icon className="h-4.5 w-4.5" aria-hidden="true" />
              <span>{item.shortLabel ?? item.label}</span>
            </NavLink>
          )
        })}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex min-h-[54px] flex-col items-center justify-center gap-1 text-micro font-medium text-text-tertiary hover:text-text-primary"
        >
          <Ellipsis className="h-4.5 w-4.5" aria-hidden="true" />
          <span>更多</span>
        </button>
      </div>
    </nav>
  )
}

export function MobileDrawer() {
  const open = useUiStore((s) => s.mobileDrawerOpen)
  const setOpen = useUiStore((s) => s.setMobileDrawerOpen)
  const { data: health } = useHealth()

  const providerBadge = health?.provider
    ? {
        tone: HEALTH_PROVIDER_BADGE[health.provider].tone,
        label: HEALTH_PROVIDER_BADGE[health.provider].headerLabel,
      }
    : null

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerContent
        side="left"
        title="Colab Pilot"
        titleExtra={
          providerBadge ? <Badge tone={providerBadge.tone}>{providerBadge.label}</Badge> : null
        }
        closeLabel="关闭菜单"
        overlayClassName="lg:hidden"
        className="w-72 max-w-[82vw] lg:hidden"
        headerClassName="min-h-13 items-center px-4 py-3"
        bodyClassName="px-3 py-3"
      >
        <nav aria-label="移动端导航" className="space-y-4">
          {MOBILE_DRAWER_GROUPS.map((group) => (
            <div key={group.id} className="space-y-1">
              <div className="px-3 pb-0.5 text-caption font-medium tracking-wide text-text-tertiary">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <MobileDrawerLink
                    key={item.path}
                    item={item}
                    onSelect={() => setOpen(false)}
                  />
                ))}
              </div>
            </div>
          ))}
        </nav>
      </DrawerContent>
    </Drawer>
  )
}
