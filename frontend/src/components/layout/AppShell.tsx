import { Outlet, useLocation } from 'react-router'
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { useRealtimeConnection } from '@/hooks'
import { ConnectionBanner } from './ConnectionBanner'
import { MobileBottomNav, MobileDrawer } from './MobileNav'
import { Sidebar } from './Sidebar'
import { TopHeader } from './TopHeader'

export function AppShell() {
  const { pathname } = useLocation()
  const { reconnect } = useRealtimeConnection()

  return (
    <div className="flex min-h-dvh w-full bg-bg-base text-text-primary">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopHeader />
        <ConnectionBanner onReconnect={reconnect} />
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 pb-24 sm:px-6 sm:py-6 lg:px-8 lg:py-6 lg:pb-8">
          <ErrorBoundary resetKeys={[pathname]} title="当前页面渲染异常">
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
      <MobileBottomNav />
      <MobileDrawer />
    </div>
  )
}
