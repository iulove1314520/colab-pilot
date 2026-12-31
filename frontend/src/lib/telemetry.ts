import { formatNumber } from '@/lib/utils'
import type { Metrics } from '@/types/api'

export interface VramUsageGb {
  vramUsedGb: number | null
  vramTotalGb: number | null
}

export function getVramUsageGb(
  metrics: Pick<Metrics, 'vram_used_mib' | 'vram_total_mib'> | null | undefined,
): VramUsageGb {
  return {
    vramUsedGb:
      metrics?.vram_used_mib != null ? metrics.vram_used_mib / 1024 : null,
    vramTotalGb:
      metrics?.vram_total_mib != null ? metrics.vram_total_mib / 1024 : null,
  }
}

export function getVramUsagePercent(
  vramUsedGb: number | null,
  vramTotalGb: number | null,
): number {
  if (vramUsedGb !== null && vramTotalGb !== null && vramTotalGb > 0) {
    return (vramUsedGb / vramTotalGb) * 100
  }
  return 0
}

export function formatVramUsageText(
  vramUsedGb: number | null,
  vramTotalGb: number | null,
): string {
  if (vramUsedGb !== null && vramTotalGb !== null) {
    return `${formatNumber(vramUsedGb, 1)} / ${formatNumber(vramTotalGb, 1)} GB`
  }
  return '不可用'
}

export function formatPercentUsageText(value: number | null | undefined): string {
  return value != null ? `${value}%` : '不可用'
}
