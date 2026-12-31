import { Suspense, lazy } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AuthGate } from '@/components/auth/LoginGate'
import { AppShell } from '@/components/layout/AppShell'
import { PageLoadingSkeleton } from '@/components/ui/StateViews'
import { useUiStore } from '@/stores/uiStore'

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
          path="/"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <DashboardPage />
            </Suspense>
          }
        />
        <Route
          path="/scheduler"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <SchedulerPage />
            </Suspense>
          }
        />
        <Route
          path="/sessions"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <SessionsPage />
            </Suspense>
          }
        />
        <Route
          path="/deploy"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <DeployPage />
            </Suspense>
          }
        />
        <Route
          path="/templates"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <TemplatesPage />
            </Suspense>
          }
        />
        <Route
          path="/history"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <HistoryPage />
            </Suspense>
          }
        />
        <Route
          path="/analytics"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <AnalyticsPage />
            </Suspense>
          }
        />
        <Route
          path="/telegram"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <TelegramPage />
            </Suspense>
          }
        />
        <Route
          path="/account"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <AccountPage />
            </Suspense>
          }
        />
        <Route
          path="/settings"
          element={
            <Suspense fallback={<PageLoadingSkeleton />}>
              <SettingsPage />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export function App() {
  const theme = useUiStore((s) => s.theme)

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthGate>
          <AppRoutes />
        </AuthGate>
      </BrowserRouter>
      <Toaster
        position="top-right"
        theme={theme === 'light' ? 'light' : 'dark'}
        toastOptions={{
          style: {
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-default)',
            color: 'var(--text-primary)',
            fontSize: '12px',
          },
        }}
      />
    </QueryClientProvider>
  )
}
