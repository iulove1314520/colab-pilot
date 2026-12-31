import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { AppNotification, ConnectionState } from '@/types/api'

export type ThemeMode = 'dark' | 'light' | 'system'

interface UiState {
  theme: ThemeMode
  sidebarCollapsed: boolean
  mobileDrawerOpen: boolean
  wsState: ConnectionState
  notifications: AppNotification[]
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
  toggleSidebar: () => void
  setMobileDrawerOpen: (open: boolean) => void
  setWsState: (state: ConnectionState) => void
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
      setWsState: (wsState) => set({ wsState }),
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
