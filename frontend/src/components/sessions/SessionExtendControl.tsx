import * as React from 'react'
import { Clock } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover'
import { cn } from '@/lib/utils'

const PRESET_MINUTES = [30, 60, 120] as const
const POSITIVE_INT_RE = /^[1-9]\d*$/
const VALIDATION_ERROR_MSG = '请输入大于 0 的正整数分钟数'

function parsePositiveMinutes(raw: string): number | null {
  const trimmed = raw.trim()
  if (!POSITIVE_INT_RE.test(trimmed)) return null
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null
  return parsed
}

export interface SessionExtendControlProps {
  disabled?: boolean
  isPending?: boolean
  onExtend: (minutes: number) => void
  /**
   * 'inline' renders presets and custom input inline (default).
   * 'popover' renders a compact clock + "延长时长" trigger that opens presets and custom input in a Popover.
   */
  mode?: 'inline' | 'popover'
  /** Alignment of PopoverContent when mode='popover'. */
  align?: 'start' | 'center' | 'end'
  /**
   * When true (in inline mode), renders preset buttons and custom input form as direct fragment children
   * so parent flex-wrap toolbars preserve direct child layout and mobile wrapping.
   */
  asFragment?: boolean
  buttonClassName?: string
  className?: string
}

interface ExtendControlsContentProps {
  disabled: boolean
  isPending: boolean
  activeMinutes: number | null
  isCustomPending: boolean
  customInput: string
  validationError: string | null
  onPresetClick: (minutes: number) => void
  onCustomInputChange: (value: string) => void
  onCustomSubmit: (e: React.FormEvent) => void
  buttonClassName?: string
}

function ExtendInlineView({
  disabled,
  isPending,
  activeMinutes,
  isCustomPending,
  customInput,
  validationError,
  onPresetClick,
  onCustomInputChange,
  onCustomSubmit,
  buttonClassName,
  asFragment,
  className,
}: ExtendControlsContentProps & { asFragment: boolean; className?: string }) {
  const isLocked = disabled || isPending

  const presetButtons = PRESET_MINUTES.map((minutes) => (
    <Button
      key={minutes}
      type="button"
      variant="secondary"
      size="sm"
      aria-label={`延长 ${minutes}m`}
      className={buttonClassName}
      disabled={isLocked}
      loading={isPending && activeMinutes === minutes}
      onClick={() => onPresetClick(minutes)}
    >
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      +{minutes}m
    </Button>
  ))

  const customForm = (
    <form onSubmit={onCustomSubmit} className="flex items-center gap-1.5" noValidate>
      <Input
        type="text"
        inputMode="numeric"
        aria-label="自定义延长分钟数"
        placeholder="自定义(分)"
        value={customInput}
        disabled={isLocked}
        onChange={(e) => onCustomInputChange(e.target.value)}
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
        disabled={isLocked}
        loading={isCustomPending}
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

function ExtendPopoverView({
  open,
  onOpenChange,
  align,
  disabled,
  isPending,
  activeMinutes,
  isCustomPending,
  customInput,
  validationError,
  onPresetClick,
  onCustomInputChange,
  onCustomSubmit,
  buttonClassName,
  className,
}: ExtendControlsContentProps & {
  open: boolean
  onOpenChange: (nextOpen: boolean) => void
  align: 'start' | 'center' | 'end'
  className?: string
}) {
  const isLocked = disabled || isPending

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled}
          loading={isPending}
          className={cn('min-h-[36px] sm:min-h-0', buttonClassName, className)}
        >
          {!isPending ? <Clock className="h-3.5 w-3.5" aria-hidden="true" /> : null}
          延长时长
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        aria-label="延长实例运行时长"
        className="w-64 space-y-2 p-2.5"
      >
        <div className="grid grid-cols-3 gap-1.5">
          {PRESET_MINUTES.map((minutes) => (
            <Button
              key={minutes}
              type="button"
              variant="secondary"
              size="sm"
              aria-label={`延长 ${minutes}m`}
              className="mono-num min-h-[36px] sm:min-h-0"
              disabled={isLocked}
              loading={isPending && activeMinutes === minutes}
              onClick={() => onPresetClick(minutes)}
            >
              +{minutes}m
            </Button>
          ))}
        </div>
        <form onSubmit={onCustomSubmit} className="flex items-center gap-1.5" noValidate>
          <Input
            type="text"
            inputMode="numeric"
            aria-label="自定义延长分钟数"
            placeholder="自定义(分)"
            value={customInput}
            disabled={isLocked}
            onChange={(e) => onCustomInputChange(e.target.value)}
            className="mono-num h-7 min-h-[36px] flex-1 px-2 py-1 text-xs sm:min-h-0"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            aria-label="确认自定义延长"
            className="min-h-[36px] shrink-0 sm:min-h-0"
            disabled={isLocked}
            loading={isCustomPending}
          >
            延长
          </Button>
        </form>
        {validationError ? (
          <p role="alert" className="w-full text-caption text-status-danger">
            {validationError}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

export function SessionExtendControl({
  disabled = false,
  isPending = false,
  onExtend,
  mode = 'inline',
  align = 'start',
  asFragment = false,
  buttonClassName,
  className,
}: SessionExtendControlProps) {
  const [open, setOpen] = React.useState(false)
  const [customInput, setCustomInput] = React.useState('')
  const [validationError, setValidationError] = React.useState<string | null>(null)
  const [activeMinutes, setActiveMinutes] = React.useState<number | null>(null)

  const isCustomPending =
    isPending &&
    activeMinutes !== null &&
    !PRESET_MINUTES.includes(activeMinutes as (typeof PRESET_MINUTES)[number])

  const triggerExtend = (minutes: number) => {
    setValidationError(null)
    setActiveMinutes(minutes)
    onExtend(minutes)
    if (mode === 'popover') {
      setOpen(false)
    }
  }

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (disabled || isPending) return
    const parsed = parsePositiveMinutes(customInput)
    if (parsed === null) {
      setValidationError(VALIDATION_ERROR_MSG)
      return
    }
    setCustomInput('')
    triggerExtend(parsed)
  }

  const handleCustomInputChange = (value: string) => {
    setCustomInput(value)
    if (validationError) setValidationError(null)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setValidationError(null)
    }
  }

  const sharedProps: ExtendControlsContentProps = {
    disabled,
    isPending,
    activeMinutes,
    isCustomPending,
    customInput,
    validationError,
    onPresetClick: triggerExtend,
    onCustomInputChange: handleCustomInputChange,
    onCustomSubmit: handleCustomSubmit,
    buttonClassName,
  }

  if (mode === 'popover') {
    return (
      <ExtendPopoverView
        {...sharedProps}
        open={open}
        onOpenChange={handleOpenChange}
        align={align}
        className={className}
      />
    )
  }

  return (
    <ExtendInlineView
      {...sharedProps}
      asFragment={asFragment}
      className={className}
    />
  )
}
