import * as React from 'react'
import { Clock } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { cn } from '@/lib/utils'

const PRESET_MINUTES = [30, 60, 120] as const
const POSITIVE_INT_RE = /^[1-9]\d*$/

export interface SessionExtendControlProps {
  disabled?: boolean
  isPending?: boolean
  onExtend: (minutes: number) => void
  /**
   * When true, renders preset buttons and custom input form as direct fragment children
   * so parent flex-wrap toolbars preserve direct child layout and mobile wrapping.
   */
  asFragment?: boolean
  buttonClassName?: string
  className?: string
}

export function SessionExtendControl({
  disabled = false,
  isPending = false,
  onExtend,
  asFragment = false,
  buttonClassName,
  className,
}: SessionExtendControlProps) {
  const [customInput, setCustomInput] = React.useState('')
  const [validationError, setValidationError] = React.useState<string | null>(null)
  const [activeMinutes, setActiveMinutes] = React.useState<number | null>(null)

  const triggerExtend = (minutes: number) => {
    setValidationError(null)
    setActiveMinutes(minutes)
    onExtend(minutes)
  }

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (disabled || isPending) return
    const trimmed = customInput.trim()
    if (!POSITIVE_INT_RE.test(trimmed)) {
      setValidationError('请输入大于 0 的正整数分钟数')
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setValidationError('请输入大于 0 的正整数分钟数')
      return
    }
    setCustomInput('')
    triggerExtend(parsed)
  }

  const presetButtons = PRESET_MINUTES.map((minutes) => (
    <Button
      key={minutes}
      type="button"
      variant="secondary"
      size="sm"
      aria-label={`延长 ${minutes}m`}
      className={buttonClassName}
      disabled={disabled || isPending}
      loading={isPending && activeMinutes === minutes}
      onClick={() => triggerExtend(minutes)}
    >
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      +{minutes}m
    </Button>
  ))

  const customForm = (
    <form
      onSubmit={handleCustomSubmit}
      className="flex items-center gap-1.5"
      noValidate
    >
      <Input
        type="text"
        inputMode="numeric"
        aria-label="自定义延长分钟数"
        placeholder="自定义(分)"
        value={customInput}
        disabled={disabled || isPending}
        onChange={(e) => {
          setCustomInput(e.target.value)
          if (validationError) setValidationError(null)
        }}
        className={cn(
          'h-7 w-24 px-2 py-1 text-xs mono-num',
          buttonClassName && 'min-h-[36px] sm:min-h-0',
        )}
      />
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        aria-label="确认自定义延长"
        className={buttonClassName}
        disabled={disabled || isPending}
        loading={
          isPending &&
          activeMinutes !== null &&
          !PRESET_MINUTES.includes(activeMinutes as (typeof PRESET_MINUTES)[number])
        }
      >
        延长
      </Button>
    </form>
  )

  const errorBanner = validationError ? (
    <p role="alert" className="w-full text-caption text-status-danger">
      {validationError}
    </p>
  ) : null

  if (asFragment) {
    return (
      <>
        {presetButtons}
        {customForm}
        {errorBanner}
      </>
    )
  }

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        {presetButtons}
        {customForm}
      </div>
      {errorBanner}
    </div>
  )
}
