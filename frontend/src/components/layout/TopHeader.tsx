import { Moon, Sun } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { Badge } from '@/components/ui/Badge'
import { Tooltip } from '@/components/ui/Tooltip'
import { useAccounts, useHealth } from '@/hooks'
import { HEALTH_PROVIDER_BADGE } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/uiStore'
import { getGoogleAccountDisplay, GOOGLE_ACCOUNT_STYLES } from './googleAccountDisplay'
import { HeaderConnectionStatus } from './HeaderConnectionStatus'
import { HeaderNotificationsMenu } from './HeaderNotificationsMenu'
import { HeaderSessionMenu } from './HeaderSessionMenu'
import { getPageTitle } from './navigation'

export function TopHeader() {
  const { pathname } = useLocation()
  const title = getPageTitle(pathname)

  const resolvedTheme = useUiStore((s) => s.resolvedTheme)
  const toggleTheme = useUiStore((s) => s.toggleTheme)

  const { data: health } = useHealth()
  const { data: accountsPage } = useAccounts()

  const primaryAccount = accountsPage?.items[0] ?? null
  const googleAccount = getGoogleAccountDisplay(primaryAccount)
  const themeActionLabel = resolvedTheme === 'dark' ? '切换浅色主题' : '切换深色主题'

  const providerBadge = health?.provider
    ? {
        tone: HEALTH_PROVIDER_BADGE[health.provider].tone,
        label: HEALTH_PROVIDER_BADGE[health.provider].headerLabel,
      }
    : null

  return (
    <header className="pt-safe sticky top-0 z-30 border-b border-border-subtle bg-bg-surface/95 backdrop-blur-xs">
      <div className="flex h-13 items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold tracking-[-0.01em] text-text-primary sm:text-title-sm">
            {title}
          </span>
          {providerBadge ? (
            <Badge tone={providerBadge.tone} className="hidden sm:inline-flex">
              {providerBadge.label}
            </Badge>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <HeaderConnectionStatus />
          <HeaderNotificationsMenu />

          {/* Current Google Account (compact icon button on mobile, full pill on md+) */}
          <Tooltip content={googleAccount.ariaLabel}>
            <Link
              to="/settings?tab=account"
              aria-label={googleAccount.ariaLabel}
              className={cn(
                'relative flex h-8 w-8 items-center justify-center rounded-md border text-xs transition-colors md:h-auto md:w-auto md:justify-start md:gap-2 md:px-2.5 md:py-1',
                GOOGLE_ACCOUNT_STYLES[googleAccount.tone].pill,
              )}
            >
              <span
                className={cn(
                  'relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-micro font-semibold md:h-4.5 md:w-4.5',
                  GOOGLE_ACCOUNT_STYLES[googleAccount.tone].avatar,
                )}
              >
                {googleAccount.initial}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full border border-bg-surface',
                    GOOGLE_ACCOUNT_STYLES[googleAccount.tone].dot,
                  )}
                />
              </span>
              <span className="hidden max-w-[140px] truncate md:inline">
                {googleAccount.label}
              </span>
            </Link>
          </Tooltip>

          {/* Theme Toggle (desktop/tablet top bar; moved into session menu on small screens) */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={themeActionLabel}
            className="hidden h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:bg-bg-subtle hover:text-text-primary cursor-pointer sm:flex"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {/* Unified Session Menu */}
          <HeaderSessionMenu
            providerBadge={providerBadge}
            resolvedTheme={resolvedTheme}
            themeActionLabel={themeActionLabel}
            onToggleTheme={toggleTheme}
          />
        </div>
      </div>
    </header>
  )
}
