import { Suspense, lazy } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router'
import { Toaster } from 'sonner'
import { configureApiAuth } from '@/api/client'
import { AuthGate } from '@/components/auth/LoginGate'
import { AppShell } from '@/components/layout/AppShell'
import { PageLoadingSkeleton } from '@/components/ui/StateViews'
import { TooltipProvider } from '@/components/ui/Tooltip'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'

configureApiAuth({
  getOperatorToken: () => useAuthStore.getState().operatorToken,
  onSessionExpired: (reason) => useAuthStore.getState().markSessionExpired(reason),
})

const AccountPage = lazy(() =>
  import('@/pages/AccountPage').then((m) => ({ default: m.AccountPage })),
)
const AnalyticsPage = lazy(() =>
  import('@/pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })),
)
const DashboardPage = lazy(() =>
  import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
)
const DeployPage = lazy(() =>
  import('@/pages/DeployPage').then((m) => ({ default: m.DeployPage })),
)
const HistoryPage = lazy(() =>
  import('@/pages/HistoryPage').then((m) => ({ default: m.HistoryPage })),
)
const SchedulerPage = lazy(() =>
  import('@/pages/SchedulerPage').then((m) => ({ default: m.SchedulerPage })),
)
const SessionsPage = lazy(() =>
  import('@/pages/SessionsPage').then((m) => ({ default: m.SessionsPage })),
)
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
)
const TelegramPage = lazy(() =>
  import('@/pages/TelegramPage').then((m) => ({ default: m.TelegramPage })),
)
const TemplatesPage = lazy(() =>
  import('@/pages/TemplatesPage').then((m) => ({ default: m.TemplatesPage })),
)

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <Outlet />
            </Suspense>
          }
        >
          <Route path="/" element={<DashboardPage />} />
          <Route path="/scheduler" element={<SchedulerPage />} />
          <Route path="/sessions" element={<SessionsPage />} />
          <Route path="/deploy" element={<DeployPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/telegram" element={<TelegramPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Route>
    </Routes>
  )
}

export function App() {
  const resolvedTheme = useUiStore((s) => s.resolvedTheme)

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <BrowserRouter>
          <AuthGate>
            <AppRoutes />
          </AuthGate>
        </BrowserRouter>
      </TooltipProvider>
      <Toaster
        position="top-right"
        offset={{ top: 'calc(env(safe-area-inset-top, 0px) + 64px)' }}
        mobileOffset={{ top: 'calc(env(safe-area-inset-top, 0px) + 64px)' }}
        theme={resolvedTheme}
        toastOptions={{
          style: {
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-default)',
            color: 'var(--text-primary)',
            boxShadow: 'var(--elevation-popover)',
            fontSize: '12px',
          },
        }}
      />
    </QueryClientProvider>
  )
}
