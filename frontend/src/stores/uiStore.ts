import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { AppNotification, ConnectionState, WsCloseReason } from '@/types/api'

export type ThemeMode = 'dark' | 'light' | 'system'
export type ResolvedTheme = 'dark' | 'light'

const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)'

export interface WsStateMeta {
  closeReason?: WsCloseReason | null
  nextRetryAt?: number | null
}

interface UiState {
  theme: ThemeMode
  resolvedTheme: ResolvedTheme
  sidebarCollapsed: boolean
  mobileDrawerOpen: boolean
  wsState: ConnectionState
  wsCloseReason: WsCloseReason | null
  wsNextRetryAt: number | null
  notifications: AppNotification[]
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
  toggleSidebar: () => void
  setMobileDrawerOpen: (open: boolean) => void
  setWsState: (state: ConnectionState, meta?: WsStateMeta) => void
  setWsNextRetryAt: (nextRetryAt: number | null) => void
  pushNotification: (n: AppNotification) => void
  markAllNotificationsRead: () => void
}

let unsubscribeSystemTheme: (() => void) | null = null

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return Boolean(window.matchMedia(DARK_SCHEME_QUERY)?.matches)
}

function resolveThemeMode(theme: ThemeMode): ResolvedTheme {
  if (theme !== 'system') return theme
  return getSystemPrefersDark() ? 'dark' : 'light'
}

function applyResolvedThemeToDocument(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.remove('dark', 'light')
  root.classList.add(resolved)
}

export function cleanupSystemThemeListener() {
  if (unsubscribeSystemTheme) {
    unsubscribeSystemTheme()
    unsubscribeSystemTheme = null
  }
}

function syncSystemThemeSubscription(
  theme: ThemeMode,
  onResolvedChange: (resolved: ResolvedTheme) => void,
) {
  cleanupSystemThemeListener()
  if (theme !== 'system') return
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return

  const mql = window.matchMedia(DARK_SCHEME_QUERY)
  if (!mql) return

  const handleChange = (event?: MediaQueryListEvent) => {
    const matches = typeof event?.matches === 'boolean' ? event.matches : mql.matches
    const nextResolved: ResolvedTheme = matches ? 'dark' : 'light'
    applyResolvedThemeToDocument(nextResolved)
    onResolvedChange(nextResolved)
  }

  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handleChange)
    unsubscribeSystemTheme = () => mql.removeEventListener('change', handleChange)
  } else if (typeof mql.addListener === 'function') {
    mql.addListener(handleChange)
    unsubscribeSystemTheme = () => mql.removeListener(handleChange)
  }
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      resolvedTheme: 'dark',
      sidebarCollapsed: false,
      mobileDrawerOpen: false,
      wsState: 'disconnected',
      wsCloseReason: null,
      wsNextRetryAt: null,
      notifications: [],
      setTheme: (theme) => {
        const resolvedTheme = resolveThemeMode(theme)
        applyResolvedThemeToDocument(resolvedTheme)
        syncSystemThemeSubscription(theme, (nextResolved) => set({ resolvedTheme: nextResolved }))
        set({ theme, resolvedTheme })
      },
      toggleTheme: () => {
        const next: ResolvedTheme = get().resolvedTheme === 'dark' ? 'light' : 'dark'
        applyResolvedThemeToDocument(next)
        cleanupSystemThemeListener()
        set({ theme: next, resolvedTheme: next })
      },
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileDrawerOpen: (open) => set({ mobileDrawerOpen: open }),
      setWsState: (wsState, meta) =>
        set((s) =>
          wsState === 'connected'
            ? {
                wsState,
                wsCloseReason: null,
                wsNextRetryAt: null,
              }
            : {
                wsState,
                wsCloseReason:
                  meta && 'closeReason' in meta ? (meta.closeReason ?? null) : s.wsCloseReason,
                wsNextRetryAt:
                  meta && 'nextRetryAt' in meta ? (meta.nextRetryAt ?? null) : s.wsNextRetryAt,
              },
        ),
      setWsNextRetryAt: (wsNextRetryAt) => set({ wsNextRetryAt }),
      pushNotification: (n) =>
        set((s) => ({
          notifications: [n, ...s.notifications].slice(0, 30),
        })),
      markAllNotificationsRead: () =>
        set((s) => ({
          notifications: s.notifications.map((item) => ({ ...item, read: true })),
        })),
    }),
    {
      name: 'colab-pilot-ui-v1',
      partialize: (state) => ({
        theme: state.theme,
        sidebarCollapsed: state.sidebarCollapsed,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return
        const resolvedTheme = resolveThemeMode(state.theme)
        applyResolvedThemeToDocument(resolvedTheme)
        syncSystemThemeSubscription(state.theme, (nextResolved) => {
          useUiStore.setState({ resolvedTheme: nextResolved })
        })
        useUiStore.setState({ resolvedTheme })
      },
    },
  ),
)
