import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { cva, type VariantProps } from 'class-variance-authority'
import { X } from 'lucide-react'
import { useDialogFocusRestore } from '@/hooks/useDialogFocusRestore'
import { cn } from '@/lib/utils'

const drawerContentVariants = cva(
  'fixed inset-y-0 z-50 flex w-full flex-col bg-bg-surface shadow-overlay focus:outline-none',
  {
    variants: {
      side: {
        left: 'left-0 max-w-xs border-r border-border-default',
        right: 'right-0 max-w-2xl border-l border-border-default',
      },
    },
    defaultVariants: {
      side: 'right',
    },
  },
)

export const Drawer = DialogPrimitive.Root
export const DrawerTrigger = DialogPrimitive.Trigger
export const DrawerClose = DialogPrimitive.Close

export interface DrawerContentProps
  extends Omit<React.ComponentProps<typeof DialogPrimitive.Content>, 'title'>,
    VariantProps<typeof drawerContentVariants> {
  title: React.ReactNode
  titleExtra?: React.ReactNode
  description?: React.ReactNode
  closeLabel?: string
  safeArea?: boolean
  overlayClassName?: string
  headerClassName?: string
  bodyClassName?: string
}

export function DrawerContent({
  side = 'right',
  title,
  titleExtra,
  description,
  closeLabel = '关闭抽屉',
  safeArea = true,
  overlayClassName,
  headerClassName,
  bodyClassName,
  className,
  children,
  onOpenAutoFocus: onOpenAutoFocusProp,
  onCloseAutoFocus: onCloseAutoFocusProp,
  ref,
  ...props
}: DrawerContentProps) {
  const { onOpenAutoFocus, onCloseAutoFocus } = useDialogFocusRestore()

  const handleOpenAutoFocus = (event: Event) => {
    onOpenAutoFocus()
    onOpenAutoFocusProp?.(event)
  }

  const handleCloseAutoFocus = (event: Event) => {
    onCloseAutoFocus(event)
    onCloseAutoFocusProp?.(event)
  }

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        className={cn('fixed inset-0 z-50 bg-bg-scrim', overlayClassName)}
      />
      <DialogPrimitive.Content
        ref={ref}
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
        className={cn(
          drawerContentVariants({ side }),
          safeArea && 'pt-safe pb-safe',
          className,
        )}
        {...(description ? {} : { 'aria-describedby': undefined })}
        {...props}
      >
        <div
          className={cn(
            'flex items-start justify-between gap-3 border-b border-border-subtle px-5 py-4',
            headerClassName,
          )}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <DialogPrimitive.Title className="text-sm font-semibold text-text-primary">
                {title}
              </DialogPrimitive.Title>
              {titleExtra}
            </div>
            {description ? (
              <DialogPrimitive.Description className="mt-1 text-xs text-text-secondary">
                {description}
              </DialogPrimitive.Description>
            ) : null}
          </div>
          <DialogPrimitive.Close
            type="button"
            aria-label={closeLabel}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-tertiary hover:bg-bg-subtle hover:text-text-primary cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        </div>

        <div className={cn('flex-1 overflow-y-auto p-5', bodyClassName)}>{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}
