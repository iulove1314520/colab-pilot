import type * as React from 'react'
import type { Bucket, Gpu } from '@/types/api'

export const MIN_NORMAL_SAMPLES = 5
export const EMPTY_BUCKETS: Bucket[] = []
export const HEATMAP_GPUS: Gpu[] = ['T4', 'L4', 'G4', 'A100', 'H100']
export const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))

export const HEAT_CELL_STYLE_0: React.CSSProperties = {
  backgroundColor: 'var(--heat-0-bg)',
  color: 'var(--heat-0-fg)',
}
export const HEAT_CELL_STYLE_LOW: React.CSSProperties = {
  backgroundColor: 'var(--heat-low-bg)',
  color: 'var(--heat-low-fg)',
}
export const HEAT_CELL_STYLE_MID: React.CSSProperties = {
  backgroundColor: 'var(--heat-mid-bg)',
  color: 'var(--heat-mid-fg)',
}
export const HEAT_CELL_STYLE_HIGH: React.CSSProperties = {
  backgroundColor: 'var(--heat-high-bg)',
  color: 'var(--heat-high-fg)',
}
export const HEAT_CELL_STYLE_100: React.CSSProperties = {
  backgroundColor: 'var(--heat-100-bg)',
  color: 'var(--heat-100-fg)',
}

export interface HeatmapCellSelection {
  dayIso: number
  dayLabel: string
  hour: string
  bucket: Bucket | undefined
}

export interface HeatmapCellDisplay {
  noSamples: boolean
  lowSample: boolean
  pctLabel: string
  ariaLabel: string
  borderClass: string
  style: React.CSSProperties | undefined
}

export function formatHeatPercent(ratio: number): string {
  if (ratio <= 0) return '0%'
  if (ratio >= 1) return '100%'
  const rounded = Math.round(ratio * 100)
  if (rounded <= 0) return '<1%'
  if (rounded >= 100) return '>99%'
  return `${rounded}%`
}

export function getHeatCellStyle(bucket: Bucket | undefined): React.CSSProperties | undefined {
  if (!bucket || bucket.requests <= 0 || bucket.success_ratio === null) {
    return undefined
  }
  const r = bucket.success_ratio
  if (r <= 0) return HEAT_CELL_STYLE_0
  if (r >= 1) return HEAT_CELL_STYLE_100
  const pct = r * 100
  if (pct < 40) return HEAT_CELL_STYLE_LOW
  if (pct < 70) return HEAT_CELL_STYLE_MID
  return HEAT_CELL_STYLE_HIGH
}

export function formatHeatmapSummaryText(bucket: Bucket | undefined): string {
  if (!bucket || bucket.requests <= 0 || bucket.success_ratio === null) {
    return '无样本（0 次有效尝试）'
  }
  if (bucket.requests < MIN_NORMAL_SAMPLES) {
    return `成功率 ${formatHeatPercent(bucket.success_ratio)}（样本少：仅 ${bucket.requests} 次尝试，成功 ${bucket.successes} 次）`
  }
  return `成功率 ${formatHeatPercent(bucket.success_ratio)} · 尝试 ${bucket.requests} 次（成功 ${bucket.successes} 次）`
}

export function buildHeatmapCellDisplay(
  dayLabel: string,
  hour: string,
  heatmapTimezone: string,
  bucket: Bucket | undefined,
): HeatmapCellDisplay {
  const noSamples = !bucket || bucket.requests <= 0 || bucket.success_ratio === null
  if (noSamples) {
    return {
      noSamples: true,
      lowSample: false,
      pctLabel: '',
      ariaLabel: `${dayLabel} ${heatmapTimezone} ${hour}:00 无样本`,
      borderClass: 'heat-insufficient-cell border-border-subtle',
      style: undefined,
    }
  }

  const lowSample = bucket.requests < MIN_NORMAL_SAMPLES
  const pctLabel = formatHeatPercent(bucket.success_ratio!)
  const ariaLabel = lowSample
    ? `${dayLabel} ${heatmapTimezone} ${hour}:00 成功率 ${pctLabel}（样本少，仅 ${bucket.requests} 次）`
    : `${dayLabel} ${heatmapTimezone} ${hour}:00 成功率 ${pctLabel}（${bucket.requests} 次）`

  return {
    noSamples: false,
    lowSample,
    pctLabel,
    ariaLabel,
    borderClass: lowSample ? 'border-dashed border-text-primary/45' : 'border-transparent',
    style: getHeatCellStyle(bucket),
  }
}

export function getNextHeatmapCoord(
  key: string,
  rowIdx: number,
  colIdx: number,
  rowCount: number,
  colCount: number,
  ctrlKey: boolean,
): { row: number; col: number } | null {
  const maxRow = rowCount - 1
  const maxCol = colCount - 1
  switch (key) {
    case 'ArrowLeft':
      return { row: rowIdx, col: Math.max(0, colIdx - 1) }
    case 'ArrowRight':
      return { row: rowIdx, col: Math.min(maxCol, colIdx + 1) }
    case 'ArrowUp':
      return { row: Math.max(0, rowIdx - 1), col: colIdx }
    case 'ArrowDown':
      return { row: Math.min(maxRow, rowIdx + 1), col: colIdx }
    case 'Home':
      return { row: ctrlKey ? 0 : rowIdx, col: 0 }
    case 'End':
      return { row: ctrlKey ? maxRow : rowIdx, col: maxCol }
    default:
      return null
  }
}
