import * as React from 'react'
import { Input } from '@/components/ui/Input'

export interface NumberInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max'
  > {
  value: number
  onValueChange: (value: number) => void
  min?: number
  max?: number
  fallback?: number
  integer?: boolean
  /**
   * When true, displays `0` as an empty string while unfocused/normalized
   * and treats an empty draft as `0` (useful for optional "no limit" thresholds).
   */
  zeroAsEmpty?: boolean
}

function formatNumericValue(value: number, zeroAsEmpty: boolean): string {
  if (!Number.isFinite(value)) return ''
  if (zeroAsEmpty && value === 0) return ''
  return String(value)
}

function clampNumericValue(
  value: number,
  min?: number,
  max?: number,
  integer?: boolean,
): number {
  let next = value
  if (min !== undefined && next < min) next = min
  if (max !== undefined && next > max) next = max
  if (integer) next = Math.round(next)
  return Object.is(next, -0) ? 0 : next
}

function isInRangeFinite(parsed: number, min?: number, max?: number): boolean {
  if (!Number.isFinite(parsed)) return false
  if (min !== undefined && parsed < min) return false
  if (max !== undefined && parsed > max) return false
  return true
}

function resolveNumericDraft(
  raw: string,
  fallback: number,
  min?: number,
  max?: number,
  integer?: boolean,
  zeroAsEmpty?: boolean,
): number {
  const trimmed = raw.trim()
  if (trimmed === '') {
    const emptyBase = zeroAsEmpty ? 0 : fallback
    return clampNumericValue(emptyBase, min, max, integer)
  }
  const parsed = Number(trimmed)
  const base = Number.isFinite(parsed) ? parsed : fallback
  return clampNumericValue(base, min, max, integer)
}

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  (
    {
      value,
      onValueChange,
      min,
      max,
      fallback,
      integer = false,
      zeroAsEmpty = false,
      onFocus,
      onBlur,
      onKeyDown,
      ...rest
    },
    ref,
  ) => {
    const [editingDraft, setEditingDraft] = React.useState<string | null>(null)
    const displayValue = editingDraft ?? formatNumericValue(value, zeroAsEmpty)
    const resolvedFallback = fallback ?? value

    const commitDraft = (raw: string): number => {
      const committed = resolveNumericDraft(
        raw,
        resolvedFallback,
        min,
        max,
        integer,
        zeroAsEmpty,
      )
      if (committed !== value) {
        onValueChange(committed)
      }
      return committed
    }

    const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
      setEditingDraft(formatNumericValue(value, zeroAsEmpty))
      onFocus?.(e)
    }

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value
      setEditingDraft(raw)

      const trimmed = raw.trim()
      if (trimmed === '') {
        if (zeroAsEmpty && value !== 0) {
          onValueChange(0)
        }
        return
      }

      const parsed = Number(trimmed)
      if (isInRangeFinite(parsed, min, max)) {
        const next = clampNumericValue(parsed, min, max, integer)
        if (next !== value) {
          onValueChange(next)
        }
      }
    }

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      if (editingDraft !== null) {
        commitDraft(editingDraft)
        setEditingDraft(null)
      }
      onBlur?.(e)
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' && editingDraft !== null) {
        const committed = commitDraft(editingDraft)
        setEditingDraft(formatNumericValue(committed, zeroAsEmpty))
      }
      onKeyDown?.(e)
    }

    return (
      <Input
        ref={ref}
        type="number"
        min={min}
        max={max}
        value={displayValue}
        onFocus={handleFocus}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        {...rest}
      />
    )
  },
)
NumberInput.displayName = 'NumberInput'
