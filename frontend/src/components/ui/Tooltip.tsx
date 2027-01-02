import * as React from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { cn } from '@/lib/utils'

const TooltipProviderPresentContext = React.createContext(false)

export function TooltipProvider({
  delayDuration = 300,
  skipDelayDuration = 150,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipProviderPresentContext.Provider value={true}>
      <TooltipPrimitive.Provider
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        {...props}
      >
        {children}
      </TooltipPrimitive.Provider>
    </TooltipProviderPresentContext.Provider>
  )
}

export const TooltipRoot = TooltipPrimitive.Root
export const TooltipTrigger = TooltipPrimitive.Trigger

export function TooltipContent({
  sideOffset = 6,
  className,
  ref,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          'z-50 max-w-xs rounded-md border border-border-default bg-bg-elevated px-2.5 py-1.5 text-caption leading-snug text-text-primary shadow-popover',
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  )
}

export interface TooltipProps {
  content?: React.ReactNode
  side?: React.ComponentProps<typeof TooltipPrimitive.Content>['side']
  align?: React.ComponentProps<typeof TooltipPrimitive.Content>['align']
  sideOffset?: number
  disabled?: boolean
  contentClassName?: string
  children: React.ReactElement
}

export function Tooltip({
  content,
  side = 'top',
  align = 'center',
  sideOffset = 6,
  disabled = false,
  contentClassName,
  children,
}: TooltipProps) {
  const hasProvider = React.useContext(TooltipProviderPresentContext)

  if (disabled || content === undefined || content === null || content === '') {
    return children
  }

  const tooltipTree = (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipContent side={side} align={align} sideOffset={sideOffset} className={contentClassName}>
        {content}
      </TooltipContent>
    </TooltipPrimitive.Root>
  )

  if (hasProvider) {
    return tooltipTree
  }

  return <TooltipPrimitive.Provider delayDuration={0}>{tooltipTree}</TooltipPrimitive.Provider>
}
