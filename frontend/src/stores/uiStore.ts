import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { AppNotification, ConnectionState, WsCloseReason } from '@/types/api'

export type ThemeMode = 'dark' | 'light' | 'system'

export interface WsStateMeta {
  closeCode?: number | null
  closeReason?: WsCloseReason | null
  nextRetryAt?: number | null
}

interface UiState {
  theme: ThemeMode
  sidebarCollapsed: boolean
  mobileDrawerOpen: boolean
  wsState: ConnectionState
  wsCloseCode: number | null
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

function applyThemeToDocument(theme: ThemeMode) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches
  const resolved = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme
  root.classList.remove('dark', 'light')
  root.classList.add(resolved)
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      sidebarCollapsed: false,
      mobileDrawerOpen: false,
      wsState: 'disconnected',
      wsCloseCode: null,
      wsCloseReason: null,
      wsNextRetryAt: null,
      notifications: [],
      setTheme: (theme) => {
        applyThemeToDocument(theme)
        set({ theme })
      },
      toggleTheme: () => {
        const next: ThemeMode = get().theme === 'dark' ? 'light' : 'dark'
        applyThemeToDocument(next)
        set({ theme: next })
      },
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileDrawerOpen: (open) => set({ mobileDrawerOpen: open }),
      setWsState: (wsState, meta) =>
        set((s) =>
          wsState === 'connected'
            ? {
                wsState,
                wsCloseCode: null,
                wsCloseReason: null,
                wsNextRetryAt: null,
              }
            : {
                wsState,
                wsCloseCode:
                  meta && 'closeCode' in meta ? (meta.closeCode ?? null) : s.wsCloseCode,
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
        if (state) {
          applyThemeToDocument(state.theme)
        }
      },
    },
  ),
)
