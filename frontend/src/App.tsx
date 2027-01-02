import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider, useRoutes } from 'react-router'
import { Toaster } from 'sonner'
import { configureApiAuth } from '@/api/client'
import { createAppRouteObjects } from '@/appRoutes'
import { TooltipProvider } from '@/components/ui/Tooltip'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'

configureApiAuth({
  getOperatorToken: () => useAuthStore.getState().operatorToken,
  onSessionExpired: (reason) => useAuthStore.getState().markSessionExpired(reason),
})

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
  const routes = React.useMemo(() => createAppRouteObjects({ withAuthGate: false }), [])
  return useRoutes(routes)
}

export function App() {
  const resolvedTheme = useUiStore((s) => s.resolvedTheme)
  const [router] = React.useState(() => createBrowserRouter(createAppRouteObjects()))

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300}>
        <RouterProvider router={router} />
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
