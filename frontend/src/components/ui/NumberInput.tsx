import * as React from 'react'
import { AlertCircle } from 'lucide-react'
import { Input } from '@/components/ui/Input'
import { cn } from '@/lib/utils'

export interface NumberInputProps
  extends Omit<
    React.ComponentProps<'input'>,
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
  /** Optional unit label appended to range messages, e.g. "分钟" -> "须不小于 15 分钟". */
  unit?: string
  /** Optional external/cross-field validation error message. */
  error?: string | null
  /** Optional muted helper caption shown below the field when no error is active. */
  hint?: string
  /** Notifies parent when the internal draft validation state changes. */
  onValidityChange?: (isValid: boolean, error: string | null) => void
  /** Hides the built-in inline error/hint caption (useful inside compact inline wrappers). */
  hideErrorMessage?: boolean
  /** Incrementing token from parent to clear any invalid draft without remounting the input. */
  resetToken?: number
}

function formatNumericValue(value: number, zeroAsEmpty: boolean): string {
  if (!Number.isFinite(value)) return ''
  if (zeroAsEmpty && value === 0) return ''
  return String(value)
}

function clampFallback(value: number, min?: number, max?: number, integer?: boolean): number {
  let next = value
  if (min !== undefined && next < min) next = min
  if (max !== undefined && next > max) next = max
  if (integer) next = Math.round(next)
  return Object.is(next, -0) ? 0 : next
}

function validateParsedNumber(
  parsed: number,
  min?: number,
  max?: number,
  integer?: boolean,
  unit?: string,
): string | null {
  if (!Number.isFinite(parsed)) return '请输入有效数值'
  const unitSuffix = unit ? ` ${unit}` : ''
  if (min !== undefined && parsed < min) return `须不小于 ${min}${unitSuffix}`
  if (max !== undefined && parsed > max) return `须不大于 ${max}${unitSuffix}`
  if (integer && !Number.isInteger(parsed)) return '请输入整数'
  return null
}

function validateDraftText(
  raw: string,
  min?: number,
  max?: number,
  integer?: boolean,
  zeroAsEmpty?: boolean,
  unit?: string,
): { error: string | null; parsed: number | null; isEmpty: boolean } {
  const trimmed = raw.trim()
  if (trimmed === '') {
    if (zeroAsEmpty) return { error: null, parsed: 0, isEmpty: true }
    return { error: null, parsed: null, isEmpty: true }
  }
  const parsed = Number(trimmed)
  const error = validateParsedNumber(parsed, min, max, integer, unit)
  if (error) return { error, parsed: null, isEmpty: false }
  const normalized = Object.is(parsed, -0) ? 0 : parsed
  return { error: null, parsed: normalized, isEmpty: false }
}

interface DraftState {
  text: string
  baseValue: number
  resetToken: number | undefined
}

function resolveInternalError(
  activeDraft: string | null,
  value: number,
  min?: number,
  max?: number,
  integer?: boolean,
  zeroAsEmpty?: boolean,
  unit?: string,
): string | null {
  if (activeDraft !== null) {
    return validateDraftText(activeDraft, min, max, integer, zeroAsEmpty, unit).error
  }
  if (zeroAsEmpty && value === 0) return null
  return validateParsedNumber(value, min, max, integer, unit)
}

function mergeDescribedBy(existing: string | undefined, messageId: string, show: boolean) {
  if (!show) return existing
  return existing ? `${existing} ${messageId}` : messageId
}

function NumberInputFeedback({
  id,
  error,
  hint,
  hidden,
}: {
  id: string
  error: string | null
  hint?: string
  hidden: boolean
}) {
  if (hidden) return null
  if (error) {
    return (
      <p
        id={id}
        role="alert"
        className="mt-1.5 flex items-center gap-1 text-caption text-status-danger"
      >
        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{error}</span>
      </p>
    )
  }
  if (hint) {
    return (
      <p id={id} className="mt-1.5 text-caption text-text-tertiary">
        {hint}
      </p>
    )
  }
  return null
}

function useValidityNotifier(
  onValidityChange: ((isValid: boolean, error: string | null) => void) | undefined,
  internalError: string | null,
) {
  const callbackRef = React.useRef(onValidityChange)

  React.useEffect(() => {
    callbackRef.current = onValidityChange
  }, [onValidityChange])

  React.useEffect(() => {
    callbackRef.current?.(internalError === null, internalError)
  }, [internalError])

  React.useEffect(() => {
    return () => {
      callbackRef.current?.(true, null)
    }
  }, [])
}

function resolveActiveDraft(
  draftState: DraftState | null,
  isFocused: boolean,
  value: number,
  resetToken: number | undefined,
): string | null {
  if (!draftState || draftState.resetToken !== resetToken) return null
  if (!isFocused && draftState.baseValue !== value) return null
  return draftState.text
}

export function NumberInput({
  value,
  onValueChange,
  min,
  max,
  fallback,
  integer = false,
  zeroAsEmpty = false,
  unit,
  error: externalError,
  hint,
  onValidityChange,
  hideErrorMessage = false,
  resetToken,
  className,
  onFocus,
  onBlur,
  onKeyDown,
  ref,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: NumberInputProps) {
  const [draftState, setDraftState] = React.useState<DraftState | null>(null)
  const [isFocused, setIsFocused] = React.useState(false)
  const messageId = React.useId()

  const activeDraft = resolveActiveDraft(draftState, isFocused, value, resetToken)
  const displayValue = activeDraft ?? formatNumericValue(value, zeroAsEmpty)
  const resolvedFallback = fallback ?? value

  const internalError = resolveInternalError(
    activeDraft,
    value,
    min,
    max,
    integer,
    zeroAsEmpty,
    unit,
  )
  const activeError = internalError ?? externalError ?? null

  useValidityNotifier(onValidityChange, internalError)

  const commitValidOrFallback = (raw: string): { committed: number | null; valid: boolean } => {
    const result = validateDraftText(raw, min, max, integer, zeroAsEmpty, unit)
    if (result.error) return { committed: null, valid: false }
    if (result.isEmpty) {
      const next = zeroAsEmpty ? 0 : clampFallback(resolvedFallback, min, max, integer)
      if (next !== value) onValueChange(next)
      return { committed: next, valid: true }
    }
    if (result.parsed !== null && result.parsed !== value) {
      onValueChange(result.parsed)
    }
    return { committed: result.parsed, valid: true }
  }

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setIsFocused(true)
    if (activeDraft === null) {
      setDraftState({
        text: formatNumericValue(value, zeroAsEmpty),
        baseValue: value,
        resetToken,
      })
    }
    onFocus?.(e)
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    const result = validateDraftText(raw, min, max, integer, zeroAsEmpty, unit)
    let nextBaseValue = value

    if (!result.error && result.parsed !== null) {
      nextBaseValue = result.parsed
      if (result.parsed !== value) onValueChange(result.parsed)
    }

    setDraftState({ text: raw, baseValue: nextBaseValue, resetToken })
  }

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    setIsFocused(false)
    if (activeDraft !== null && commitValidOrFallback(activeDraft).valid) {
      setDraftState(null)
    }
    onBlur?.(e)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && activeDraft !== null) {
      const { committed, valid } = commitValidOrFallback(activeDraft)
      if (valid && committed !== null) {
        setDraftState({
          text: formatNumericValue(committed, zeroAsEmpty),
          baseValue: committed,
          resetToken,
        })
      }
    }
    onKeyDown?.(e)
  }

  const showMessage = !hideErrorMessage && Boolean(activeError || hint)

  return (
    <>
      <Input
        ref={ref}
        type="number"
        min={min}
        max={max}
        value={displayValue}
        aria-invalid={activeError ? true : undefined}
        aria-describedby={mergeDescribedBy(ariaDescribedBy, messageId, showMessage)}
        className={cn(
          activeError &&
            'border-status-danger ring-2 ring-status-danger/20 focus:border-status-danger',
          className,
        )}
        onFocus={handleFocus}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        {...rest}
      />
      <NumberInputFeedback
        id={messageId}
        error={activeError}
        hint={hint}
        hidden={hideErrorMessage}
      />
    </>
  )
}
