import * as React from 'react'
import { ProgressBar } from '@/components/ui/Progress'
import {
  formatPercentUsageText,
  formatVramUsageText,
  getVramUsagePercent,
} from '@/lib/telemetry'
import { cn } from '@/lib/utils'

type ProgressTone = 'accent' | 'info' | 'warn' | 'danger'

export interface TelemetryUsageBarProps {
  label: string
  valueText: string
  percent: number
  icon?: React.ReactNode
  tone?: ProgressTone
  headerSpacingClass?: string
  className?: string
}

export function TelemetryUsageBar({
  label,
  valueText,
  percent,
  icon,
  tone = 'accent',
  headerSpacingClass = 'mb-1',
  className,
}: TelemetryUsageBarProps) {
  return (
    <div className={className}>
      <div
        className={cn(
          'flex items-center justify-between text-xs',
          headerSpacingClass,
        )}
      >
        <span
          className={cn(
            'text-text-secondary',
            icon ? 'flex items-center gap-1.5' : undefined,
          )}
        >
          {icon}
          {label}
        </span>
        <span className="mono-num font-medium text-text-primary">{valueText}</span>
      </div>
      <ProgressBar value={percent} tone={tone} />
    </div>
  )
}

export interface PercentTelemetryBarProps {
  label: string
  percent: number | null | undefined
  icon?: React.ReactNode
  tone?: ProgressTone
  headerSpacingClass?: string
  className?: string
}

export function PercentTelemetryBar({
  label,
  percent,
  icon,
  tone = 'accent',
  headerSpacingClass,
  className,
}: PercentTelemetryBarProps) {
  return (
    <TelemetryUsageBar
      label={label}
      icon={icon}
      valueText={formatPercentUsageText(percent)}
      percent={percent ?? 0}
      tone={tone}
      headerSpacingClass={headerSpacingClass}
      className={className}
    />
  )
}

export interface VramTelemetryBarProps {
  vramUsedGb: number | null
  vramTotalGb: number | null
  label?: string
  headerSpacingClass?: string
  className?: string
}

export function VramTelemetryBar({
  vramUsedGb,
  vramTotalGb,
  label = '显存占用',
  headerSpacingClass,
  className,
}: VramTelemetryBarProps) {
  return (
    <TelemetryUsageBar
      label={label}
      valueText={formatVramUsageText(vramUsedGb, vramTotalGb)}
      percent={getVramUsagePercent(vramUsedGb, vramTotalGb)}
      tone="info"
      headerSpacingClass={headerSpacingClass}
      className={className}
    />
  )
}
