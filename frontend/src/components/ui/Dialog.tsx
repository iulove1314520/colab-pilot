import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

export const Dialog = DialogPrimitive.Root

export function DialogContent({
  className,
  children,
  footer,
  title,
  description,
  dismissible = true,
}: {
  className?: string
  children: React.ReactNode
  footer?: React.ReactNode
  title: string
  description?: string
  dismissible?: boolean
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-bg-scrim" />
      <DialogPrimitive.Content
        onEscapeKeyDown={dismissible ? undefined : (e) => e.preventDefault()}
        onPointerDownOutside={dismissible ? undefined : (e) => e.preventDefault()}
        onInteractOutside={dismissible ? undefined : (e) => e.preventDefault()}
        className={cn(
          'fixed left-1/2 top-1/2 z-50 flex max-h-[88dvh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-border-default bg-bg-surface shadow-overlay focus:outline-none',
          className,
        )}
      >
        <div
          data-testid="dialog-header"
          className="flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle px-5 py-4"
        >
          <div>
            <DialogPrimitive.Title className="text-sm font-semibold text-text-primary">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-1 text-xs text-text-secondary">
                {description}
              </DialogPrimitive.Description>
            ) : null}
          </div>
          {dismissible ? (
            <DialogPrimitive.Close
              aria-label="关闭弹窗"
              className="rounded-md p-1 text-text-tertiary hover:bg-bg-subtle hover:text-text-primary cursor-pointer"
            >
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          ) : null}
        </div>
        <div data-testid="dialog-body" className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children}
        </div>
        {footer ? (
          <div
            data-testid="dialog-footer"
            className="pb-safe shrink-0 border-t border-border-subtle bg-bg-surface"
          >
            <div className="px-5 py-3.5">{footer}</div>
          </div>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}
