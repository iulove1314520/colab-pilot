import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const calloutVariants = cva('border leading-relaxed', {
  variants: {
    tone: {
      info: 'border-status-info/30 bg-status-info-bg text-status-info',
      warn: 'border-status-warn/30 bg-status-warn-bg text-status-warn',
      danger: 'border-status-danger/30 bg-status-danger-bg text-status-danger',
      active: 'border-accent-border bg-status-active-bg text-status-active',
      neutral: 'border-border-subtle bg-bg-subtle/50 text-text-secondary',
    },
    size: {
      sm: 'rounded-md px-2.5 py-1.5 text-caption',
      md: 'rounded-md px-3 py-2 text-xs',
    },
  },
  defaultVariants: {
    tone: 'info',
    size: 'md',
  },
})

export interface CalloutProps
  extends Omit<React.ComponentProps<'div'>, 'title' | 'role'>,
    VariantProps<typeof calloutVariants> {
  icon?: React.ReactNode
  title?: React.ReactNode
  action?: React.ReactNode
  role?: 'status' | 'alert' | 'none'
}

export function Callout({
  tone = 'info',
  size = 'md',
  icon,
  title,
  action,
  role,
  className,
  children,
  ref,
  ...props
}: CalloutProps) {
  const resolvedRole = role === 'none' ? undefined : (role ?? (tone === 'danger' ? 'alert' : 'status'))
  const hasAction = Boolean(action)
  const hasStructuredContent = Boolean(icon || title || action)

  if (!hasStructuredContent) {
    return (
      <div
        ref={ref}
        role={resolvedRole}
        className={cn(calloutVariants({ tone, size }), className)}
        {...props}
      >
        {children}
      </div>
    )
  }

  return (
    <div
      ref={ref}
      role={resolvedRole}
      className={cn(
        calloutVariants({ tone, size }),
        hasAction
          ? 'flex flex-wrap items-center justify-between gap-2'
          : 'flex items-start gap-2',
        className,
      )}
      {...props}
    >
      <div className={cn('flex min-w-0 items-start gap-2', hasAction && 'flex-1')}>
        {icon ? (
          <span className="mt-0.5 shrink-0" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          {title ? <div className="font-medium text-text-primary">{title}</div> : null}
          {children}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}
