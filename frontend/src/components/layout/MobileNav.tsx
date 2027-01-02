import { NavLink } from 'react-router'
import { Ellipsis } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Drawer, DrawerContent } from '@/components/ui/Drawer'
import { useHealth } from '@/hooks'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/uiStore'
import { BOTTOM_NAV, MOBILE_BAR_PATHS, PRIMARY_NAV, type NavItem } from './navigation'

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
  const barItems = PRIMARY_NAV.filter((item) => MOBILE_BAR_PATHS.includes(item.path))

  return (
    <nav
      aria-label="移动端底部导航"
      className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-bg-surface/95 backdrop-blur-xs lg:hidden"
    >
      <div className="grid grid-cols-5">
        {barItems.map((item) => {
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

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerContent
        side="left"
        title="Colab Pilot"
        titleExtra={health?.provider === 'mock' ? <Badge tone="warn">Mock</Badge> : null}
        closeLabel="关闭菜单"
        overlayClassName="lg:hidden"
        className="w-72 max-w-[82vw] lg:hidden"
        headerClassName="h-13 items-center px-4 py-0"
        bodyClassName="px-3 py-3"
      >
        <nav aria-label="移动端导航">
          <div className="space-y-0.5">
            {PRIMARY_NAV.map((item) => (
              <MobileDrawerLink key={item.path} item={item} onSelect={() => setOpen(false)} />
            ))}
          </div>
          <div className="mt-4 space-y-0.5 border-t border-border-subtle pt-3">
            {BOTTOM_NAV.map((item) => (
              <MobileDrawerLink key={item.path} item={item} onSelect={() => setOpen(false)} />
            ))}
          </div>
        </nav>
      </DrawerContent>
    </Drawer>
  )
}
