import * as React from 'react'
import { UNSAFE_DataRouterContext, useBlocker, type Blocker } from 'react-router'
import type { UnsavedChangesGuard } from '@/hooks'
import { ConfirmDialog } from './ConfirmDialog'

function DataRouterBlocker({
  when,
  onBlockerChange,
}: {
  when: boolean
  onBlockerChange: (blocker: Blocker | null) => void
}) {
  const blocker = useBlocker(
    React.useCallback(
      ({ currentLocation, nextLocation }) =>
        when && currentLocation.pathname !== nextLocation.pathname,
      [when],
    ),
  )

  React.useEffect(() => {
    if (!when && blocker.state === 'blocked') {
      blocker.proceed()
    }
  }, [when, blocker])

  React.useEffect(() => {
    onBlockerChange(blocker)
    return () => onBlockerChange(null)
  }, [blocker, onBlockerChange])

  return null
}

interface UnsavedChangesDialogProps {
  guard: UnsavedChangesGuard
  blockRouteLeave?: boolean
  title?: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
}

export function UnsavedChangesDialog({
  guard,
  blockRouteLeave = true,
  title = '放弃未保存的修改？',
  description = '当前表单有尚未保存的更改，离开后这些修改将会丢失。',
  confirmLabel = '放弃修改',
  cancelLabel = '继续编辑',
}: UnsavedChangesDialogProps) {
  const hasDataRouter = React.useContext(UNSAFE_DataRouterContext) !== null
  const [routeBlocker, setRouteBlocker] = React.useState<Blocker | null>(null)

  const isRouteBlocked = routeBlocker?.state === 'blocked'
  const open = isRouteBlocked || guard.hasPendingAction

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) return
      if (routeBlocker?.state === 'blocked') {
        routeBlocker.reset()
        return
      }
      guard.cancelDiscard()
    },
    [routeBlocker, guard],
  )

  const handleConfirm = React.useCallback(() => {
    if (routeBlocker?.state === 'blocked') {
      routeBlocker.proceed()
      return
    }
    guard.confirmDiscard()
  }, [routeBlocker, guard])

  return (
    <>
      {hasDataRouter && blockRouteLeave ? (
        <DataRouterBlocker when={guard.isDirty} onBlockerChange={setRouteBlocker} />
      ) : null}
      <ConfirmDialog
        open={open}
        onOpenChange={handleOpenChange}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        cancelLabel={cancelLabel}
        destructive
        onConfirm={handleConfirm}
      />
    </>
  )
}
