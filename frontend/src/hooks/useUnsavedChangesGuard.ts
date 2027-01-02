import * as React from 'react'

export interface UseUnsavedChangesGuardOptions {
  enableBeforeUnload?: boolean
}

export interface UnsavedChangesGuard {
  isDirty: boolean
  hasPendingAction: boolean
  guardAction: (action: () => void) => void
  confirmDiscard: () => void
  cancelDiscard: () => void
}

/**
 * Shared dirty-state guard hook:
 * - Registers a browser `beforeunload` warning only while `isDirty` is true.
 * - Mediates in-page transitions (tab/app/template switches, modal closes) via `guardAction`.
 * Pair with `<UnsavedChangesDialog guard={guard} />` for in-app confirmation and data-router blocking.
 */
export function useUnsavedChangesGuard(
  isDirty: boolean,
  options?: UseUnsavedChangesGuardOptions,
): UnsavedChangesGuard {
  const enableBeforeUnload = options?.enableBeforeUnload ?? true
  const [pendingAction, setPendingAction] = React.useState<(() => void) | null>(null)

  React.useEffect(() => {
    if (!isDirty || !enableBeforeUnload) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [isDirty, enableBeforeUnload])

  const guardAction = React.useCallback(
    (action: () => void) => {
      if (!isDirty) {
        action()
        return
      }
      setPendingAction(() => action)
    },
    [isDirty],
  )

  const confirmDiscard = React.useCallback(() => {
    const next = pendingAction
    setPendingAction(null)
    next?.()
  }, [pendingAction])

  const cancelDiscard = React.useCallback(() => {
    setPendingAction(null)
  }, [])

  return {
    isDirty,
    hasPendingAction: isDirty && pendingAction !== null,
    guardAction,
    confirmDiscard,
    cancelDiscard,
  }
}
