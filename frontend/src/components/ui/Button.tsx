import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none',
  {
    variants: {
      variant: {
        primary:
          'bg-accent text-white hover:bg-accent-hover border border-transparent shadow-surface',
        secondary:
          'bg-bg-subtle text-text-primary hover:bg-bg-elevated border border-border-default',
        outline:
          'bg-transparent text-text-primary hover:bg-bg-subtle border border-border-default',
        ghost: 'bg-transparent text-text-secondary hover:text-text-primary hover:bg-bg-subtle',
        danger:
          'bg-status-danger-bg text-status-danger hover:bg-status-danger-solid hover:text-white border border-status-danger/30',
        dangerSolid:
          'bg-status-danger-solid text-white hover:opacity-90 border border-transparent shadow-surface',
      },
      size: {
        sm: 'h-7 px-2.5 text-xs',
        md: 'h-8 px-3 text-xs sm:h-8 min-h-[36px] sm:min-h-0',
        lg: 'h-9 px-4 text-sm min-h-[42px] sm:min-h-0',
        icon: 'h-8 w-8 min-h-[36px] min-w-[36px] sm:min-h-0 sm:min-w-0',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'md',
    },
  },
)

export interface ButtonProps
  extends React.ComponentProps<'button'>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  loading?: boolean
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  children,
  disabled,
  ref,
  ...props
}: ButtonProps) {
  if (asChild) {
    return (
      <Slot
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      >
        {children}
      </Slot>
    )
  }
  return (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  )
}
