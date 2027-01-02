import * as React from 'react'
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
  const mainRef = React.useRef<HTMLElement>(null)

  return (
    <div className="flex min-h-dvh w-full bg-bg-base text-text-primary">
      <a
        href="#main-content"
        onClick={(e) => {
          e.preventDefault()
          mainRef.current?.focus()
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:border focus:border-accent focus:bg-bg-surface focus:px-3.5 focus:py-2 focus:text-xs focus:font-medium focus:text-text-primary focus:shadow-popover"
      >
        跳至主要内容
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopHeader />
        <ConnectionBanner onReconnect={reconnect} />
        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 pb-24 sm:px-6 sm:py-6 lg:px-8 lg:py-6 lg:pb-8"
        >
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
