import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Outlet, useLocation } from 'react-router-dom'
import { realtimeClient } from '@/api/wsClient'
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import { ConnectionBanner } from './ConnectionBanner'
import { MobileBottomNav, MobileDrawer } from './MobileNav'
import { Sidebar } from './Sidebar'
import { TopHeader } from './TopHeader'

export function AppShell() {
  const queryClient = useQueryClient()
  const { pathname } = useLocation()

  React.useEffect(() => {
    realtimeClient.connect(queryClient)

    const isSessionExpired = () => {
      const { authStatus, authenticated, operatorToken } = useAuthStore.getState()
      return authStatus === 'session_expired' && !authenticated && !operatorToken
    }

    const handleOnline = () => {
      if (isSessionExpired()) return
      if (useUiStore.getState().wsState !== 'connected') {
        realtimeClient.reconnectNow()
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      if (isSessionExpired()) return
      if (useUiStore.getState().wsState !== 'connected') {
        realtimeClient.reconnectNow()
      } else {
        realtimeClient.checkLiveness()
      }
    }

    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      realtimeClient.disconnect()
    }
  }, [queryClient])

  return (
    <div className="flex min-h-dvh w-full bg-bg-base text-text-primary">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopHeader />
        <ConnectionBanner onReconnect={() => realtimeClient.reconnectNow()} />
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
