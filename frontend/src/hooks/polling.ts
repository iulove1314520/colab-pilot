import { useUiStore } from '@/stores/uiStore'
import type { ConnectionState } from '@/types/api'
import type { QueryOverrides } from './types'

export type RefetchWhen<TData> = (data: TData | undefined) => boolean

/**
 * Resolves the effective refetchInterval for WebSocket-covered queries.
 * - Explicit caller overrides (`refetchInterval !== undefined`) always take precedence.
 * - When WebSocket is connected, polling pauses (`false`).
 * - When WebSocket is not connected (`reconnecting`, `disconnected`, `auth_failed`),
 *   polling falls back to `fallbackIntervalMs`.
 */
export function resolveWsAwareRefetchInterval(
  wsState: ConnectionState,
  fallbackIntervalMs: number,
  override?: QueryOverrides['refetchInterval'],
): number | false {
  if (override !== undefined) return override
  return wsState === 'connected' ? false : fallbackIntervalMs
}

/**
 * Reactively subscribes to `useUiStore((s) => s.wsState)` so TanStack Query
 * restarts or stops timers immediately on WebSocket state transitions.
 */
export function useWsAwareRefetchInterval(
  fallbackIntervalMs: number,
  override?: QueryOverrides['refetchInterval'],
): number | false {
  const wsState = useUiStore((s) => s.wsState)
  return resolveWsAwareRefetchInterval(wsState, fallbackIntervalMs, override)
}

/**
 * Combines a WS-aware base interval with an optional data-driven predicate so
 * idle/terminal resources remain paused even during WebSocket fallback.
 */
export function resolveConditionalRefetchInterval<TData>(
  baseInterval: number | false,
  refetchWhen?: RefetchWhen<TData>,
): number | false | ((query: { state: { data: TData | undefined } }) => number | false) {
  if (baseInterval === false || !refetchWhen) return baseInterval
  return (query) => (refetchWhen(query.state.data) ? baseInterval : false)
}
