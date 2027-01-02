import { act, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/App'
import { cleanupSystemThemeListener, useUiStore } from '@/stores/uiStore'
import indexHtmlRaw from '../../index.html?raw'

async function readLocalTextFile(relativePath: string): Promise<string> {
  const fsModuleId = 'node:fs'
  const fs = (await import(/* @vite-ignore */ fsModuleId)) as {
    readFileSync: (path: URL, encoding: 'utf8') => string
  }
  return fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

const toasterThemeSpy = vi.fn()

vi.mock('sonner', async () => {
  const actual = await vi.importActual<typeof import('sonner')>('sonner')
  return {
    ...actual,
    Toaster: (props: { theme?: string }) => {
      toasterThemeSpy(props.theme)
      return <div data-testid="sonner-toaster" data-theme={props.theme} />
    },
  }
})

vi.mock('@/components/auth/LoginGate', () => ({
  AuthGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

vi.mock('@/components/layout/AppShell', () => ({
  AppShell: () => <div data-testid="app-shell" />,
}))

type Rgba = [number, number, number, number]

function parseCssColor(value: string): Rgba | null {
  const trimmed = value.trim()
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1)
    if (hex.length !== 6) return null
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      1,
    ]
  }
  const rgbaMatch = trimmed.match(/^rgba?\(([^)]+)\)$/)
  if (!rgbaMatch) return null
  const parts = rgbaMatch[1].split(',').map((p) => Number(p.trim()))
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null
  return [parts[0], parts[1], parts[2], parts[3] ?? 1]
}

function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const alpha = fg[3]
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
    1,
  ]
}

function relativeLuminance(color: Rgba): number {
  const toLinear = (channel: number) => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * toLinear(color[0]) + 0.7152 * toLinear(color[1]) + 0.0722 * toLinear(color[2])
}

function contrastRatio(c1: Rgba, c2: Rgba): number {
  const l1 = relativeLuminance(c1)
  const l2 = relativeLuminance(c2)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function extractColorTokens(cssBlock: string): Record<string, Rgba> {
  const tokens: Record<string, Rgba> = {}
  for (const match of cssBlock.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const parsed = parseCssColor(match[2])
    if (parsed) {
      tokens[match[1]] = parsed
    }
  }
  return tokens
}

function createMockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches
  const listeners = new Set<(event: MediaQueryListEvent) => void>()

  const mql = {
    media: '(prefers-color-scheme: dark)',
    get matches() {
      return matches
    },
    onchange: null,
    addEventListener: vi.fn((type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.add(listener)
    }),
    removeEventListener: vi.fn((type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.delete(listener)
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }

  return {
    mql,
    listeners,
    setMatches(next: boolean) {
      matches = next
      const event = { matches: next, media: mql.media } as MediaQueryListEvent
      for (const listener of listeners) {
        listener(event)
      }
    },
  }
}

const PROD_TSX_FILES = import.meta.glob('/src/**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('Design System v2 WCAG 2.1 AA contrast and static token audit', () => {
  it('passes WCAG 2.1 AA across all 52 semantic text and interactive border token pairs in both themes', async () => {
    const tokensCssRaw = await readLocalTextFile('../styles/tokens.css')
    const [darkBlock, lightBlock] = tokensCssRaw.split(/\.light\s*\{/)
    expect(darkBlock).toBeTruthy()
    expect(lightBlock).toBeTruthy()

    const white: Rgba = [255, 255, 255, 1]
    const themes = [
      { name: 'dark', tokens: extractColorTokens(darkBlock) },
      { name: 'light', tokens: extractColorTokens(lightBlock) },
    ]

    const failures: string[] = []
    let checkedCount = 0

    for (const { name, tokens } of themes) {
      const pairs: Array<[string, Rgba, Rgba, number]> = [
        ['text-primary on bg-base', tokens['--text-primary'], tokens['--bg-base'], 4.5],
        ['text-primary on bg-surface', tokens['--text-primary'], tokens['--bg-surface'], 4.5],
        ['text-primary on bg-subtle', tokens['--text-primary'], tokens['--bg-subtle'], 4.5],
        ['text-primary on bg-elevated', tokens['--text-primary'], tokens['--bg-elevated'], 4.5],
        ['text-primary on bg-inset', tokens['--text-primary'], tokens['--bg-inset'], 4.5],
        ['text-secondary on bg-base', tokens['--text-secondary'], tokens['--bg-base'], 4.5],
        ['text-secondary on bg-surface', tokens['--text-secondary'], tokens['--bg-surface'], 4.5],
        ['text-secondary on bg-subtle', tokens['--text-secondary'], tokens['--bg-subtle'], 4.5],
        ['text-secondary on bg-elevated', tokens['--text-secondary'], tokens['--bg-elevated'], 4.5],
        ['text-tertiary on bg-base', tokens['--text-tertiary'], tokens['--bg-base'], 4.5],
        ['text-tertiary on bg-surface', tokens['--text-tertiary'], tokens['--bg-surface'], 4.5],
        ['text-tertiary on bg-subtle', tokens['--text-tertiary'], tokens['--bg-subtle'], 4.5],
        ['white on accent', white, tokens['--accent'], 4.5],
        ['white on accent-hover', white, tokens['--accent-hover'], 4.5],
        ['white on status-danger-solid', white, tokens['--status-danger-solid'], 4.5],
        ['accent-text on bg-base', tokens['--accent-text'], tokens['--bg-base'], 4.5],
        ['accent-text on bg-surface', tokens['--accent-text'], tokens['--bg-surface'], 4.5],
        [
          'accent-text on accent-muted',
          tokens['--accent-text'],
          compositeOver(tokens['--accent-muted'], tokens['--bg-surface']),
          4.5,
        ],
        [
          'status-active on status-active-bg',
          tokens['--status-active'],
          compositeOver(tokens['--status-active-bg'], tokens['--bg-surface']),
          4.5,
        ],
        [
          'status-info on status-info-bg',
          tokens['--status-info'],
          compositeOver(tokens['--status-info-bg'], tokens['--bg-surface']),
          4.5,
        ],
        [
          'status-warn on status-warn-bg',
          tokens['--status-warn'],
          compositeOver(tokens['--status-warn-bg'], tokens['--bg-surface']),
          4.5,
        ],
        [
          'status-danger on status-danger-bg',
          tokens['--status-danger'],
          compositeOver(tokens['--status-danger-bg'], tokens['--bg-surface']),
          4.5,
        ],
        [
          'status-neutral on status-neutral-bg',
          tokens['--status-neutral'],
          compositeOver(tokens['--status-neutral-bg'], tokens['--bg-surface']),
          4.5,
        ],
        ['border-default on bg-surface', tokens['--border-default'], tokens['--bg-surface'], 3.0],
        ['border-strong on bg-surface', tokens['--border-strong'], tokens['--bg-surface'], 3.0],
        [
          'accent-border on bg-surface',
          compositeOver(tokens['--accent-border'], tokens['--bg-surface']),
          tokens['--bg-surface'],
          3.0,
        ],
      ]

      for (const [label, fg, bg, threshold] of pairs) {
        checkedCount += 1
        const ratio = contrastRatio(fg, bg)
        if (ratio < threshold) {
          failures.push(`[${name}] ${label}: ${ratio.toFixed(2)}:1 < ${threshold}:1`)
        }
      }
    }

    expect(checkedCount).toBe(52)
    expect(failures).toEqual([])
  })

  it('has zero arbitrary text-[Npx], rounded-[Npx], or bg-black/65 classes in production TSX and adopts semantic tokens', () => {
    const violations: string[] = []
    let semanticRadiusCount = 0
    let semanticScrimCount = 0
    let semanticShadowCount = 0

    for (const [filePath, source] of Object.entries(PROD_TSX_FILES)) {
      if (filePath.includes('/test/')) continue

      const arbitraryText = source.match(/text-\[\d+px\]/g) ?? []
      const arbitraryRadius = source.match(/rounded-\[\d+px\]/g) ?? []
      const hardcodedScrim = source.match(/bg-black\/65/g) ?? []

      if (arbitraryText.length > 0) {
        violations.push(`${filePath}: arbitrary font sizes ${arbitraryText.join(', ')}`)
      }
      if (arbitraryRadius.length > 0) {
        violations.push(`${filePath}: arbitrary radii ${arbitraryRadius.join(', ')}`)
      }
      if (hardcodedScrim.length > 0) {
        violations.push(`${filePath}: hardcoded scrim bg-black/65`)
      }

      semanticRadiusCount += (source.match(/\brounded-(?:2xs|xs)\b/g) ?? []).length
      semanticScrimCount += (source.match(/\bbg-bg-scrim\b/g) ?? []).length
      semanticShadowCount += (source.match(/\bshadow-(?:surface|popover|overlay)\b/g) ?? []).length
    }

    expect(violations).toEqual([])
    expect(semanticRadiusCount).toBeGreaterThan(0)
    expect(semanticScrimCount).toBeGreaterThanOrEqual(3)
    expect(semanticShadowCount).toBeGreaterThan(0)
  })

  it('aligns frontend/index.html light theme-color meta tag with light --bg-base (#f7f8fa)', () => {
    expect(indexHtmlRaw).toMatch(
      /<meta\s+name="theme-color"\s+content="#f7f8fa"\s+media="\(prefers-color-scheme:\s*light\)"\s*\/>/i,
    )
  })
})

describe('Live OS system theme sync and Toaster resolution', () => {
  const originalMatchMedia = window.matchMedia

  afterEach(() => {
    cleanupSystemThemeListener()
    window.matchMedia = originalMatchMedia
    toasterThemeSpy.mockClear()
    useUiStore.getState().setTheme('dark')
  })

  it('updates document classes, resolvedTheme, and Toaster live when OS color scheme changes in system mode, and cleans up listeners', async () => {
    const mockMedia = createMockMatchMedia(false)
    window.matchMedia = vi.fn().mockImplementation(() => mockMedia.mql)

    useUiStore.getState().setTheme('system')
    expect(useUiStore.getState().theme).toBe('system')
    expect(useUiStore.getState().resolvedTheme).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(mockMedia.listeners.size).toBe(1)

    const { getByTestId } = render(<App />)
    expect(getByTestId('sonner-toaster')).toHaveAttribute('data-theme', 'light')

    act(() => {
      mockMedia.setMatches(true)
    })

    await waitFor(() => {
      expect(useUiStore.getState().resolvedTheme).toBe('dark')
      expect(document.documentElement.classList.contains('dark')).toBe(true)
      expect(document.documentElement.classList.contains('light')).toBe(false)
      expect(getByTestId('sonner-toaster')).toHaveAttribute('data-theme', 'dark')
    })

    act(() => {
      mockMedia.setMatches(false)
    })

    await waitFor(() => {
      expect(useUiStore.getState().resolvedTheme).toBe('light')
      expect(document.documentElement.classList.contains('light')).toBe(true)
      expect(getByTestId('sonner-toaster')).toHaveAttribute('data-theme', 'light')
    })

    // Switching away from system mode removes the matchMedia listener cleanly
    act(() => {
      useUiStore.getState().setTheme('dark')
    })

    expect(mockMedia.mql.removeEventListener).toHaveBeenCalledTimes(1)
    expect(mockMedia.listeners.size).toBe(0)
    expect(useUiStore.getState().resolvedTheme).toBe('dark')

    // Subsequent OS scheme changes must not override explicit dark mode
    act(() => {
      mockMedia.setMatches(false)
    })
    expect(useUiStore.getState().resolvedTheme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })
})
