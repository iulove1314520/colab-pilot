import * as React from 'react'
import { cn } from '@/lib/utils'

interface TabsContextValue {
  value: string
  onValueChange: (value: string) => void
  idPrefix: string
}

const TabsContext = React.createContext<TabsContextValue | null>(null)

function useTabsContext() {
  const ctx = React.useContext(TabsContext)
  if (!ctx) {
    throw new Error('Tabs subcomponents must be rendered inside <Tabs>.')
  }
  return ctx
}

export interface TabsProps<T extends string = string> {
  value: T
  onValueChange: (value: T) => void
  idPrefix?: string
  className?: string
  children: React.ReactNode
}

export function Tabs<T extends string = string>({
  value,
  onValueChange,
  idPrefix,
  className,
  children,
}: TabsProps<T>) {
  const generatedId = React.useId()
  const resolvedPrefix = idPrefix ?? generatedId

  const handleChange = React.useCallback(
    (next: string) => {
      onValueChange(next as T)
    },
    [onValueChange],
  )

  const contextValue = React.useMemo(
    () => ({ value, onValueChange: handleChange, idPrefix: resolvedPrefix }),
    [value, handleChange, resolvedPrefix],
  )

  return (
    <TabsContext.Provider value={contextValue}>
      <div className={className}>{children}</div>
    </TabsContext.Provider>
  )
}

export function TabsList({
  className,
  onKeyDown,
  ref,
  ...props
}: React.ComponentProps<'div'>) {
  const { onValueChange } = useTabsContext()

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented) return

    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
    if (!keys.includes(event.key)) return

    const tabElements = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'),
    )
    if (tabElements.length === 0) return

    const activeElement = document.activeElement as HTMLButtonElement | null
    const currentIndex = activeElement ? tabElements.indexOf(activeElement) : -1
    if (currentIndex === -1) return

    let nextIndex = currentIndex
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % tabElements.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + tabElements.length) % tabElements.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = tabElements.length - 1
    }

    const nextTab = tabElements[nextIndex]
    const nextValue = nextTab?.dataset.value
    if (nextTab && nextValue !== undefined) {
      event.preventDefault()
      nextTab.focus()
      onValueChange(nextValue)
    }
  }

  return (
    <div
      ref={ref}
      role="tablist"
      onKeyDown={handleKeyDown}
      className={cn(
        'inline-flex items-center rounded-lg border border-border-subtle bg-bg-surface p-1',
        className,
      )}
      {...props}
    />
  )
}

export interface TabsTriggerProps extends Omit<React.ComponentProps<'button'>, 'value'> {
  value: string
}

export function TabsTrigger({
  value,
  className,
  onClick,
  ref,
  ...props
}: TabsTriggerProps) {
  const { value: activeValue, onValueChange, idPrefix } = useTabsContext()
  const isSelected = activeValue === value

  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      id={`${idPrefix}-tab-${value}`}
      data-value={value}
      aria-selected={isSelected}
      aria-controls={`${idPrefix}-panel-${value}`}
      tabIndex={isSelected ? 0 : -1}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) {
          onValueChange(value)
        }
      }}
      className={cn(
        'cursor-pointer rounded-md px-4 py-1.5 text-xs font-medium transition-colors sm:text-sm disabled:pointer-events-none disabled:opacity-45',
        isSelected
          ? 'bg-accent text-white shadow-surface'
          : 'text-text-secondary hover:text-text-primary',
        className,
      )}
      {...props}
    />
  )
}

export interface TabsContentProps extends React.ComponentProps<'div'> {
  value: string
}

export function TabsContent({
  value,
  className,
  children,
  ref,
  ...props
}: TabsContentProps) {
  const { value: activeValue, idPrefix } = useTabsContext()
  if (activeValue !== value) {
    return null
  }

  return (
    <div
      ref={ref}
      role="tabpanel"
      id={`${idPrefix}-panel-${value}`}
      aria-labelledby={`${idPrefix}-tab-${value}`}
      className={className}
      {...props}
    >
      {children}
    </div>
  )
}
