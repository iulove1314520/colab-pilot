import * as React from 'react'
import { cn } from '@/lib/utils'

export function Label({ className, ref, ...props }: React.ComponentProps<'label'>) {
  return (
    <label
      ref={ref}
      className={cn('block text-xs font-medium text-text-secondary mb-1.5', className)}
      {...props}
    />
  )
}

export function Input({ className, ref, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      ref={ref}
      className={cn(
        'flex h-8 w-full min-h-[38px] sm:min-h-0 rounded-md border border-border-default bg-bg-inset px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-tertiary transition-colors focus:border-accent disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export function Textarea({ className, ref, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'flex min-h-[76px] w-full rounded-md border border-border-default bg-bg-inset px-2.5 py-2 text-xs text-text-primary placeholder:text-text-tertiary transition-colors focus:border-accent disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export function SelectField({ className, ref, ...props }: React.ComponentProps<'select'>) {
  return (
    <select
      ref={ref}
      className={cn(
        'flex h-8 w-full min-h-[38px] sm:min-h-0 rounded-md border border-border-default bg-bg-inset px-2.5 py-1 text-xs text-text-primary transition-colors focus:border-accent disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export function Checkbox({
  className,
  ref,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'>) {
  return (
    <input
      ref={ref}
      type="checkbox"
      className={cn(
        'h-4 w-4 rounded-xs border border-border-default bg-bg-inset accent-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export function FileInput({
  className,
  ref,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'>) {
  return <input ref={ref} type="file" className={cn('hidden', className)} {...props} />
}
