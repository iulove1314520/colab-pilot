import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const tableVariants = cva('w-full text-left', {
  variants: {
    density: {
      default: 'text-xs',
      compact: 'text-caption',
    },
  },
  defaultVariants: {
    density: 'default',
  },
})

export interface DataTableProps
  extends React.ComponentProps<'table'>,
    VariantProps<typeof tableVariants> {
  wrapperClassName?: string
  mobileView?: React.ReactNode
}

export function DataTable({
  density,
  wrapperClassName,
  mobileView,
  className,
  children,
  ref,
  ...props
}: DataTableProps) {
  return (
    <>
      <div
        className={cn(
          'overflow-x-auto',
          mobileView ? 'hidden md:block' : undefined,
          wrapperClassName,
        )}
      >
        <table ref={ref} className={cn(tableVariants({ density }), className)} {...props}>
          {children}
        </table>
      </div>
      {mobileView ?? null}
    </>
  )
}

export function DataTableHeader({
  className,
  ref,
  ...props
}: React.ComponentProps<'thead'>) {
  return (
    <thead
      ref={ref}
      className={cn(
        'border-b border-border-subtle bg-bg-subtle/50 text-caption text-text-tertiary',
        className,
      )}
      {...props}
    />
  )
}

export function DataTableBody({
  className,
  ref,
  ...props
}: React.ComponentProps<'tbody'>) {
  return (
    <tbody
      ref={ref}
      className={cn('divide-y divide-border-subtle', className)}
      {...props}
    />
  )
}

export interface DataTableRowProps extends React.ComponentProps<'tr'> {
  selected?: boolean
  interactive?: boolean
}

export function DataTableRow({
  selected,
  interactive,
  className,
  ref,
  ...props
}: DataTableRowProps) {
  return (
    <tr
      ref={ref}
      aria-selected={selected}
      className={cn(
        'transition-colors',
        interactive && 'cursor-pointer',
        selected ? 'bg-accent-muted/40' : 'hover:bg-bg-subtle/40',
        className,
      )}
      {...props}
    />
  )
}

export interface DataTableHeadProps extends Omit<React.ComponentProps<'th'>, 'scope'> {
  scope?: 'col' | 'colgroup'
  align?: 'left' | 'right'
  compact?: boolean
}

export function DataTableHead({
  scope = 'col',
  align = 'left',
  compact = false,
  className,
  ref,
  ...props
}: DataTableHeadProps) {
  return (
    <th
      ref={ref}
      scope={scope}
      className={cn(
        compact ? 'px-3 py-2 font-medium' : 'px-4 py-2.5 font-medium',
        align === 'right' && 'text-right',
        className,
      )}
      {...props}
    />
  )
}

export interface DataTableCellProps extends React.ComponentProps<'td'> {
  align?: 'left' | 'right'
  mono?: boolean
  compact?: boolean
}

export function DataTableCell({
  align = 'left',
  mono = false,
  compact = false,
  className,
  ref,
  ...props
}: DataTableCellProps) {
  return (
    <td
      ref={ref}
      className={cn(
        compact ? 'px-3 py-2' : 'px-4 py-2.5',
        align === 'right' && 'text-right',
        mono && 'mono-num',
        className,
      )}
      {...props}
    />
  )
}
