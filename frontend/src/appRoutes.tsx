import { Suspense, lazy } from 'react'
import { Navigate, Outlet, type RouteObject } from 'react-router'
import { AuthGate } from '@/components/auth/LoginGate'
import { AppShell } from '@/components/layout/AppShell'
import { PageLoadingSkeleton } from '@/components/ui/StateViews'

const pages = {
  analytics: lazy(() =>
    import('@/pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })),
  ),
  dashboard: lazy(() =>
    import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
  ),
  deploy: lazy(() => import('@/pages/DeployPage').then((m) => ({ default: m.DeployPage }))),
  history: lazy(() => import('@/pages/HistoryPage').then((m) => ({ default: m.HistoryPage }))),
  scheduler: lazy(() =>
    import('@/pages/SchedulerPage').then((m) => ({ default: m.SchedulerPage })),
  ),
  sessions: lazy(() => import('@/pages/SessionsPage').then((m) => ({ default: m.SessionsPage }))),
  settings: lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))),
  templates: lazy(() =>
    import('@/pages/TemplatesPage').then((m) => ({ default: m.TemplatesPage })),
  ),
}

export function createAppRouteObjects(options?: { withAuthGate?: boolean }): RouteObject[] {
  const withAuthGate = options?.withAuthGate ?? true
  const shellRoute: RouteObject = {
    element: <AppShell />,
    children: [
      {
        element: (
          <Suspense fallback={<PageLoadingSkeleton />}>
            <Outlet />
          </Suspense>
        ),
        children: [
          { path: '/', element: <pages.dashboard /> },
          { path: '/scheduler', element: <pages.scheduler /> },
          { path: '/sessions', element: <pages.sessions /> },
          { path: '/deploy', element: <pages.deploy /> },
          { path: '/templates', element: <pages.templates /> },
          { path: '/history', element: <pages.history /> },
          { path: '/analytics', element: <pages.analytics /> },
          { path: '/telegram', element: <Navigate to="/settings?tab=telegram" replace /> },
          { path: '/account', element: <Navigate to="/settings?tab=account" replace /> },
          { path: '/settings', element: <pages.settings /> },
          { path: '*', element: <Navigate to="/" replace /> },
        ],
      },
    ],
  }

  if (!withAuthGate) return [shellRoute]

  return [
    {
      element: (
        <AuthGate>
          <Outlet />
        </AuthGate>
      ),
      children: [shellRoute],
    },
  ]
}
