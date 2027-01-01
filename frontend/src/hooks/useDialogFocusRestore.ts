import * as React from 'react'

export function useDialogFocusRestore() {
  const previousFocusRef = React.useRef<HTMLElement | null>(null)

  const onOpenAutoFocus = React.useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement
    }
  }, [])

  const onCloseAutoFocus = React.useCallback((event: Event) => {
    const target = previousFocusRef.current
    previousFocusRef.current = null
    if (target?.isConnected) {
      event.preventDefault()
      target.focus()
    }
  }, [])

  return { onOpenAutoFocus, onCloseAutoFocus }
}
